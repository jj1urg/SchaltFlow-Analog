import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  FlipHorizontal2,
  FlipVertical2,
  PanelRight,
  Plus,
  RefreshCw,
  RotateCw,
  Sliders,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  COMPONENT_CATALOG,
  DEFAULT_IC_PINS,
  getCompatibleReplacementTypes,
  STANDARD_LABELS,
} from '../core/catalog';
import {
  buildSpiceTextareaPropsPatch,
  formatEngineeringValue,
  parseEngineeringValue,
  parseSpiceLibrary,
  resetGenericIcSpiceProps,
} from '../core/solver';
import { NumericDraftInput } from './NumericDraftInput';
import {
  ComponentInstance,
  ComponentProps,
  ComponentSimParams,
  ComponentType,
  CustomIcPinSpec,
  LabelPosition,
  MosfetCircleMode,
  MosfetStyle,
  PinSide,
  PortSimMode,
  ProjectDocument,
  SheetDocument,
  SourceWaveform,
  SumPortSign,
  SymbolStandard,
  VccStyle,
  Wire,
  WireLineStyle,
} from '../core/types';

interface InspectorPanelProps {
  project: ProjectDocument;
  sheet: SheetDocument | null;
  selectedComponentIds: Set<string>;
  selectedWireIds: Set<string>;
  onCloseSidebar?: () => void;
  onUpdateComponent: (
    id: string,
    patch: Partial<Pick<ComponentInstance, 'refDes' | 'value' | 'rotation' | 'flipX' | 'flipY'>>,
    propsPatch?: Partial<ComponentProps>,
  ) => void;
  onReplaceComponent: (id: string, newType: ComponentType) => void;
  onRotateSelected: () => void;
  onFlipSelected: (axis: 'x' | 'y') => void;
  onUpdateWire: (
    id: string | Iterable<string>,
    patch: Partial<Pick<Wire, 'netLabel' | 'arrow' | 'lineStyle'>>,
  ) => void;
  onRerouteWire: (wireId?: string) => void;
  onDeleteSelection: (keepWires?: boolean) => void;
  onRenameSheet: (sheetId: string, name: string) => void;
  onToggleShowPinDots: () => void;
  simActive?: boolean;
}

const MATH_CHIPS = [
  { label: 'Ω', insert: '\\Omega', title: 'オーム (\\Omega)' },
  { label: 'μ', insert: '\\mu', title: 'マイクロ (\\mu)' },
  { label: 'π', insert: '\\pi', title: '円周率 (\\pi)' },
  { label: 'ω', insert: '\\omega', title: '角周波数 (\\omega)' },
  { label: '√{}', insert: '\\sqrt{}', cursorOffset: 1, title: '平方根 (\\sqrt{...})' },
  { label: 'a/b', insert: '\\frac{}{}', cursorOffset: 3, title: '分数 (\\frac{分子}{分母})' },
  { label: '_{}', insert: '_{}', cursorOffset: 1, title: '下付き (_{...})' },
  { label: '^{}', insert: '^{}', cursorOffset: 1, title: '上付き (^{...})' },
  { label: 'x̄', insert: '\\overline{}', cursorOffset: 1, title: '上線 (\\overline{...} / ~{...})' },
  { label: '±', insert: '\\pm', title: 'プラスマイナス (\\pm)' },
  { label: '∥', insert: '\\parallel', title: '並列記号 (\\parallel)' },
  { label: '∠', insert: '\\angle', title: '位相角 (\\angle)' },
];

const LABEL_GRID_CELLS: Array<{ pos: LabelPosition; glyph: string; title: string }> = [
  { pos: 'top-left', glyph: '↖', title: '左上' },
  { pos: 'top', glyph: '↑', title: '上' },
  { pos: 'top-right', glyph: '↗', title: '右上' },
  { pos: 'left', glyph: '←', title: '左' },
  { pos: 'auto', glyph: '自動', title: '自動 (向きに追従)' },
  { pos: 'right', glyph: '→', title: '右' },
  { pos: 'bottom-left', glyph: '↙', title: '左下' },
  { pos: 'bottom', glyph: '↓', title: '下' },
  { pos: 'bottom-right', glyph: '↘', title: '右下' },
];

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  project,
  sheet,
  selectedComponentIds,
  selectedWireIds,
  onCloseSidebar,
  onUpdateComponent,
  onReplaceComponent,
  onRotateSelected,
  onFlipSelected,
  onUpdateWire,
  onRerouteWire,
  onDeleteSelection,
  onRenameSheet,
  onToggleShowPinDots,
  simActive = false,
}) => {
  const [activeMathField, setActiveMathField] = useState<'refDes' | 'value'>('value');
  const [spiceBoxOpen, setSpiceBoxOpen] = useState(false);
  const refDesInputRef = useRef<HTMLInputElement>(null);
  const valueInputRef = useRef<HTMLInputElement>(null);
  const spiceFileInputRef = useRef<HTMLInputElement>(null);

  const selectedComp =
    sheet && selectedComponentIds.size === 1
      ? (sheet.components.find((c) => selectedComponentIds.has(c.id)) ?? null)
      : null;

  useEffect(() => {
    setSpiceBoxOpen(Boolean(selectedComp?.props.spiceSubckt?.trim()));
  }, [selectedComp?.id]);

  const insertMathChip = (insert: string, cursorOffset = 0) => {
    if (!selectedComp) return;
    const field: 'refDes' | 'value' =
      selectedComp.type === 'TEXT_LABEL' || selectedComp.type === 'FRAME_BOX'
        ? 'value'
        : activeMathField;
    const inputEl = field === 'refDes' ? refDesInputRef.current : valueInputRef.current;
    const current = field === 'refDes' ? selectedComp.refDes : selectedComp.value;
    const start = inputEl?.selectionStart ?? current.length;
    const end = inputEl?.selectionEnd ?? current.length;
    const next = `${current.slice(0, start)}${insert}${current.slice(end)}`;
    onUpdateComponent(selectedComp.id, field === 'refDes' ? { refDes: next } : { value: next });
    const nextCaret = start + insert.length - cursorOffset;
    requestAnimationFrame(() => {
      if (inputEl) {
        inputEl.focus();
        inputEl.setSelectionRange(nextCaret, nextCaret);
      }
    });
  };

  const selectedWire =
    sheet && selectedComponentIds.size === 0 && selectedWireIds.size === 1
      ? (sheet.wires.find((w) => selectedWireIds.has(w.id)) ?? null)
      : null;

  const totalSelected = selectedComponentIds.size + selectedWireIds.size;

  const hideLabelPos =
    selectedComp &&
    (selectedComp.type === 'TEXT_LABEL' ||
      selectedComp.type === 'CTRL_BLOCK' ||
      selectedComp.type === 'CTRL_INTEGRATOR' ||
      selectedComp.type === 'CTRL_GAIN' ||
      selectedComp.type === 'CTRL_SATURATION' ||
      selectedComp.type === 'CTRL_BRANCH' ||
      selectedComp.type === 'DSP_DELAY');

  return (
    <aside className="inspector-panel">
      <div className="panel-header">
        <span className="panel-title">
          <Sliders size={14} /> プロパティ
        </span>
        {onCloseSidebar && (
          <button
            className="icon-btn panel-close-btn"
            onClick={onCloseSidebar}
            title="右インスペクタを隠す"
            aria-label="右インスペクタを隠す"
          >
            <PanelRight size={15} />
          </button>
        )}
      </div>

      <div className="inspector-scroll">
        {selectedComp && (
          <div className="inspector-section">
            <div className="inspector-badge-row">
              <span className="inspector-type-badge">
                {COMPONENT_CATALOG[selectedComp.type].shortName}
              </span>
              <span className="inspector-type-name">
                {COMPONENT_CATALOG[selectedComp.type].name}
              </span>
            </div>

            {/* Transform Controls */}
            <div className="btn-row-3">
              <button className="mini-btn" onClick={onRotateSelected} title="90° 時計回り回転 (R)">
                <RotateCw size={13} /> 回転 ({selectedComp.rotation}°)
              </button>
              <button
                className={`mini-btn ${selectedComp.flipX ? 'active-blue' : ''}`}
                onClick={() => onFlipSelected('x')}
                title="左右反転 (H)"
              >
                <FlipHorizontal2 size={13} /> 左右
              </button>
              <button
                className={`mini-btn ${selectedComp.flipY ? 'active-blue' : ''}`}
                onClick={() => onFlipSelected('y')}
                title="上下反転 (V)"
              >
                <FlipVertical2 size={13} /> 上下
              </button>
            </div>

            {/* RefDes */}
            {selectedComp.type !== 'TEXT_LABEL' && selectedComp.type !== 'FRAME_BOX' && (
              <div className="field-stack">
                <div className="field-label-row">
                  <label>記号名 (RefDes)</label>
                  <label className="inline-check">
                    <input
                      type="checkbox"
                      checked={selectedComp.props.showRefDes ?? true}
                      onChange={(e) =>
                        onUpdateComponent(selectedComp.id, {}, { showRefDes: e.target.checked })
                      }
                    />
                    表示
                  </label>
                </div>
                <input
                  ref={refDesInputRef}
                  className="text-input"
                  value={selectedComp.refDes}
                  placeholder="例: R_1, V_{DD}, \hat{v}_1"
                  onFocus={() => setActiveMathField('refDes')}
                  onChange={(e) => onUpdateComponent(selectedComp.id, { refDes: e.target.value })}
                />
              </div>
            )}

            {/* Value / Expression */}
            <div className="field-stack">
              <div className="field-label-row">
                <label>
                  {selectedComp.type === 'TEXT_LABEL'
                    ? 'テキスト / 数式'
                    : selectedComp.type === 'FRAME_BOX'
                      ? '見出しラベル (任意)'
                      : '定数・値 (Value)'}
                </label>
                {selectedComp.type !== 'TEXT_LABEL' && (
                  <label className="inline-check">
                    <input
                      type="checkbox"
                      checked={selectedComp.props.showValue ?? true}
                      onChange={(e) =>
                        onUpdateComponent(selectedComp.id, {}, { showValue: e.target.checked })
                      }
                    />
                    表示
                  </label>
                )}
              </div>
              <input
                ref={valueInputRef}
                className="text-input"
                value={selectedComp.value}
                placeholder="例: 10k\Omega, 100\sqrt{2}, \frac{1}{sC}"
                onFocus={() => setActiveMathField('value')}
                onChange={(e) => onUpdateComponent(selectedComp.id, { value: e.target.value })}
              />
              <div
                className="math-chip-row"
                title={`クリックで${selectedComp.type === 'TEXT_LABEL' || activeMathField === 'value' ? '定数・値' : '記号名'}欄のカーソル位置へTeX記号を挿入`}
              >
                {MATH_CHIPS.map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    className="chip-btn"
                    title={chip.title}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => insertMathChip(chip.insert, chip.cursorOffset ?? 0)}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>

            {/* 8-Neighbor Label Position Picker */}
            {!hideLabelPos && (
              <div className="field-stack">
                <div className="field-label-row">
                  <label>ラベル配置 (8近傍)</label>
                  <button
                    className={`chip-btn ${(selectedComp.props.labelPosition ?? 'auto') === 'hidden' ? 'active-chip' : ''}`}
                    onClick={() =>
                      onUpdateComponent(
                        selectedComp.id,
                        {},
                        {
                          labelPosition:
                            selectedComp.props.labelPosition === 'hidden' ? 'auto' : 'hidden',
                        },
                      )
                    }
                  >
                    非表示
                  </button>
                </div>
                <div className="label-pos-grid" role="group" aria-label="ラベル配置8近傍">
                  {LABEL_GRID_CELLS.map((cell) => {
                    const active = (selectedComp.props.labelPosition ?? 'auto') === cell.pos;
                    return (
                      <button
                        key={cell.pos}
                        className={`label-pos-cell ${active ? 'active' : ''}`}
                        title={cell.title}
                        onClick={() =>
                          onUpdateComponent(selectedComp.id, {}, { labelPosition: cell.pos })
                        }
                      >
                        {cell.glyph}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Component-specific properties */}
            {(selectedComp.type === 'OPAMP' || selectedComp.type === 'COMPARATOR') && (
              <div className="field-stack">
                <label>記号形状</label>
                <select
                  className="select-input"
                  value={selectedComp.props.opampShape ?? 'triangle'}
                  onChange={(e) =>
                    onUpdateComponent(
                      selectedComp.id,
                      {},
                      { opampShape: e.target.value as 'triangle' | 'iec-rect' },
                    )
                  }
                >
                  <option value="triangle">正三角形 (慣用 / IEEE)</option>
                  <option value="iec-rect">長方形 (JIS C 0617 / IEC 60617)</option>
                </select>
                <label className="inline-check">
                  <input
                    type="checkbox"
                    checked={Boolean(selectedComp.props.opampSwapInputs)}
                    onChange={(e) =>
                      onUpdateComponent(selectedComp.id, {}, { opampSwapInputs: e.target.checked })
                    }
                  />
                  非反転(+) を上側にする
                </label>
                <label className="inline-check">
                  <input
                    type="checkbox"
                    checked={Boolean(selectedComp.props.opampPowerPins)}
                    onChange={(e) =>
                      onUpdateComponent(selectedComp.id, {}, { opampPowerPins: e.target.checked })
                    }
                  />
                  電源端子 (V+ / V-) を表示
                </label>
                {selectedComp.type === 'COMPARATOR' && (
                  <label className="inline-check">
                    <input
                      type="checkbox"
                      checked={selectedComp.props.comparatorHysteresis !== false}
                      onChange={(e) =>
                        onUpdateComponent(
                          selectedComp.id,
                          {},
                          { comparatorHysteresis: e.target.checked },
                        )
                      }
                    />
                    ヒステリシス記号を表示
                  </label>
                )}
              </div>
            )}

            {selectedComp.type === 'DC_VOLTAGE' && (
              <div className="field-stack">
                <label>直流電圧源シンボル形状</label>
                <select
                  className="select-input"
                  value={selectedComp.props.dcSourceStyle ?? 'auto'}
                  onChange={(e) =>
                    onUpdateComponent(
                      selectedComp.id,
                      {},
                      {
                        dcSourceStyle: e.target.value as 'auto' | 'circle' | 'cell' | 'battery',
                      },
                    )
                  }
                >
                  <option value="auto">規格設定に自動追従</option>
                  <option value="circle">円形 (±)</option>
                  <option value="cell">平行線 (単セル電池)</option>
                  <option value="battery">平行線 (組電池 2セル)</option>
                </select>
              </div>
            )}

            {selectedComp.type === 'BATTERY' && (
              <div className="field-stack">
                <label>電池セル構成</label>
                <select
                  className="select-input"
                  value={selectedComp.props.batteryStyle ?? 'single'}
                  onChange={(e) =>
                    onUpdateComponent(
                      selectedComp.id,
                      {},
                      { batteryStyle: e.target.value as 'single' | 'multi' },
                    )
                  }
                >
                  <option value="single">単セル (長短 1対)</option>
                  <option value="multi">組電池 (長短 2対)</option>
                </select>
              </div>
            )}

            {selectedComp.type === 'CURRENT_SOURCE' && (
              <div className="field-stack">
                <label>電流源シンボル形状</label>
                <select
                  className="select-input"
                  value={selectedComp.props.currentSourceStyle ?? 'auto'}
                  onChange={(e) =>
                    onUpdateComponent(
                      selectedComp.id,
                      {},
                      {
                        currentSourceStyle: e.target.value as
                          | 'auto'
                          | 'iec-bar'
                          | 'arrow'
                          | 'double-circle',
                      },
                    )
                  }
                >
                  <option value="auto">規格設定に自動追従</option>
                  <option value="iec-bar">IEC 横棒 + 外側矢印</option>
                  <option value="arrow">円内矢印 (IEEE / 慣用)</option>
                  <option value="double-circle">二重丸 (教科書慣用)</option>
                </select>
              </div>
            )}

            {selectedComp.type === 'VOLTAGE_ARROW' && (
              <div className="field-stack">
                <label>電圧矢印スタイル</label>
                <select
                  className="select-input"
                  value={selectedComp.props.arrowStyle ?? 'curved'}
                  onChange={(e) =>
                    onUpdateComponent(
                      selectedComp.id,
                      {},
                      { arrowStyle: e.target.value as 'curved' | 'straight' | 'double' },
                    )
                  }
                >
                  <option value="curved">弧状片矢印 (標準)</option>
                  <option value="straight">直線片矢印</option>
                  <option value="double">直線両矢印 (↕)</option>
                </select>
                <label>矢印の長さ ({selectedComp.props.arrowLength ?? 80}px)</label>
                <input
                  type="range"
                  min={40}
                  max={180}
                  step={20}
                  value={selectedComp.props.arrowLength ?? 80}
                  onChange={(e) =>
                    onUpdateComponent(selectedComp.id, {}, { arrowLength: Number(e.target.value) })
                  }
                />
                <label className="inline-check">
                  <input
                    type="checkbox"
                    checked={Boolean(selectedComp.props.voltageArrowPolarity)}
                    onChange={(e) =>
                      onUpdateComponent(
                        selectedComp.id,
                        {},
                        { voltageArrowPolarity: e.target.checked },
                      )
                    }
                  />
                  先端(+)/根元(−)の極性記号を表示
                </label>
              </div>
            )}

            {selectedComp.type === 'CURRENT_ARROW' && (
              <div className="field-stack">
                <label>矢印の長さ ({selectedComp.props.arrowLength ?? 60}px)</label>
                <input
                  type="range"
                  min={40}
                  max={120}
                  step={20}
                  value={selectedComp.props.arrowLength ?? 60}
                  onChange={(e) =>
                    onUpdateComponent(selectedComp.id, {}, { arrowLength: Number(e.target.value) })
                  }
                />
              </div>
            )}

            {selectedComp.type === 'SWITCH_SPST' && (
              <div className="field-stack">
                <label className="inline-check">
                  <input
                    type="checkbox"
                    checked={Boolean(selectedComp.props.switchClosed)}
                    onChange={(e) =>
                      onUpdateComponent(selectedComp.id, {}, { switchClosed: e.target.checked })
                    }
                  />
                  閉状態 (Closed) で描画
                </label>
              </div>
            )}

            {selectedComp.type === 'SWITCH_SPDT' && (
              <div className="field-stack">
                <label>接点位置</label>
                <select
                  className="select-input"
                  value={selectedComp.props.switchPosition ?? 'up'}
                  onChange={(e) =>
                    onUpdateComponent(
                      selectedComp.id,
                      {},
                      { switchPosition: e.target.value as 'up' | 'down' },
                    )
                  }
                >
                  <option value="up">上側接点 (1)</option>
                  <option value="down">下側接点 (2)</option>
                </select>
              </div>
            )}

            {selectedComp.type === 'PUSH_BUTTON' && (
              <div className="field-stack">
                <label>接点タイプ</label>
                <select
                  className="select-input"
                  value={selectedComp.props.pushButtonType ?? 'no'}
                  onChange={(e) =>
                    onUpdateComponent(
                      selectedComp.id,
                      {},
                      { pushButtonType: e.target.value as 'no' | 'nc' },
                    )
                  }
                >
                  <option value="no">常開 (NO / Normally Open)</option>
                  <option value="nc">常閉 (NC / Normally Closed)</option>
                </select>
              </div>
            )}

            {selectedComp.type === 'THERMISTOR' && (
              <div className="field-stack">
                <label>温度係数</label>
                <select
                  className="select-input"
                  value={selectedComp.props.thermistorType ?? 'ntc'}
                  onChange={(e) =>
                    onUpdateComponent(
                      selectedComp.id,
                      {},
                      { thermistorType: e.target.value as 'ntc' | 'ptc' },
                    )
                  }
                >
                  <option value="ntc">NTC (−t°)</option>
                  <option value="ptc">PTC (+t°)</option>
                </select>
              </div>
            )}

            {selectedComp.type === 'PORT' && (
              <div className="field-stack">
                <label className="inline-check">
                  <input
                    type="checkbox"
                    checked={Boolean(selectedComp.props.filledPort)}
                    onChange={(e) =>
                      onUpdateComponent(selectedComp.id, {}, { filledPort: e.target.checked })
                    }
                  />
                  塗りつぶし端子 (黒丸) にする
                </label>
              </div>
            )}

            {selectedComp.type === 'VCC' && (
              <div className="field-stack">
                <label>電源シンボル形状</label>
                <select
                  className="select-input"
                  value={selectedComp.props.vccStyle ?? 'bar'}
                  onChange={(e) =>
                    onUpdateComponent(selectedComp.id, {}, { vccStyle: e.target.value as VccStyle })
                  }
                >
                  <option value="bar">水平バー (標準)</option>
                  <option value="bar-circle">水平バー + 白丸 (IC電源レール)</option>
                  <option value="circle">白丸</option>
                  <option value="arrow">上向き矢印</option>
                </select>
              </div>
            )}

            {(selectedComp.type === 'MOSFET_N' || selectedComp.type === 'MOSFET_P') && (
              <div className="field-stack">
                <label>MOSFET シンボル表記</label>
                <select
                  className="select-input"
                  value={
                    selectedComp.props.mosfetStyle ??
                    (selectedComp.props.mosfetShowBulk ? 'ic-4pin' : 'discrete')
                  }
                  onChange={(e) =>
                    onUpdateComponent(
                      selectedComp.id,
                      {},
                      {
                        mosfetStyle: e.target.value as MosfetStyle,
                        mosfetShowBulk: e.target.value === 'ic-4pin',
                      },
                    )
                  }
                >
                  <option value="discrete">標準 3端子 (分割チャネル・バルク内部接続)</option>
                  <option value="ic-4pin">IC 4端子 (連続チャネル・独立バックゲート B)</option>
                  <option value="ic-3pin">
                    IC 3端子 (連続チャネル・バックゲート省略・ソース矢印)
                  </option>
                  <option value="ic-digital">IC 3端子 (デジタル CMOS・バックゲート省略)</option>
                </select>
                <label>丸囲み (外円)</label>
                <select
                  className="select-input"
                  value={selectedComp.props.mosfetCircle ?? 'auto'}
                  onChange={(e) =>
                    onUpdateComponent(
                      selectedComp.id,
                      {},
                      { mosfetCircle: e.target.value as MosfetCircleMode },
                    )
                  }
                >
                  <option value="auto">自動 (標準は規格追従 / IC表記は省略)</option>
                  <option value="hide">省略 (丸囲みなし)</option>
                  <option value="show">表示 (丸囲みあり)</option>
                </select>
              </div>
            )}

            {(selectedComp.type === 'DSP_ADDER' || selectedComp.type === 'DSP_MULTIPLIER') && (
              <div className="field-stack">
                <label className="inline-check">
                  <input
                    type="checkbox"
                    checked={selectedComp.props.sumShowArrows !== false}
                    onChange={(e) =>
                      onUpdateComponent(selectedComp.id, {}, { sumShowArrows: e.target.checked })
                    }
                  />
                  入力辺に矢印を表示
                </label>
                <label>各辺の役割 (未接続の入力辺は自動非表示)</label>
                <div className="btn-row-2">
                  <select
                    className="select-input"
                    value={selectedComp.props.sumLeftSign ?? '+'}
                    onChange={(e) =>
                      onUpdateComponent(
                        selectedComp.id,
                        {},
                        { sumLeftSign: e.target.value as SumPortSign },
                      )
                    }
                    title="左端子の役割"
                  >
                    <option value="+">
                      {selectedComp.type === 'DSP_ADDER' ? '左: 入力 +' : '左: 入力'}
                    </option>
                    {selectedComp.type === 'DSP_ADDER' && <option value="-">左: 入力 −</option>}
                    <option value="out">左: 出力</option>
                    <option value="none">左: なし</option>
                  </select>
                  <select
                    className="select-input"
                    value={selectedComp.props.sumRightSign ?? 'out'}
                    onChange={(e) =>
                      onUpdateComponent(
                        selectedComp.id,
                        {},
                        { sumRightSign: e.target.value as SumPortSign },
                      )
                    }
                    title="右端子の役割"
                  >
                    <option value="+">
                      {selectedComp.type === 'DSP_ADDER' ? '右: 入力 +' : '右: 入力'}
                    </option>
                    {selectedComp.type === 'DSP_ADDER' && <option value="-">右: 入力 −</option>}
                    <option value="out">右: 出力</option>
                    <option value="none">右: なし</option>
                  </select>
                  <select
                    className="select-input"
                    value={selectedComp.props.sumTopSign ?? 'none'}
                    onChange={(e) =>
                      onUpdateComponent(
                        selectedComp.id,
                        {},
                        { sumTopSign: e.target.value as SumPortSign },
                      )
                    }
                    title="上端子の役割"
                  >
                    <option value="+">
                      {selectedComp.type === 'DSP_ADDER' ? '上: 入力 +' : '上: 入力'}
                    </option>
                    {selectedComp.type === 'DSP_ADDER' && <option value="-">上: 入力 −</option>}
                    <option value="out">上: 出力</option>
                    <option value="none">上: なし</option>
                  </select>
                  <select
                    className="select-input"
                    value={selectedComp.props.sumBottomSign ?? '+'}
                    onChange={(e) =>
                      onUpdateComponent(
                        selectedComp.id,
                        {},
                        { sumBottomSign: e.target.value as SumPortSign },
                      )
                    }
                    title="下端子の役割"
                  >
                    <option value="+">
                      {selectedComp.type === 'DSP_ADDER' ? '下: 入力 +' : '下: 入力'}
                    </option>
                    {selectedComp.type === 'DSP_ADDER' && <option value="-">下: 入力 −</option>}
                    <option value="out">下: 出力</option>
                    <option value="none">下: なし</option>
                  </select>
                </div>
              </div>
            )}

            {selectedComp.type === 'RTL_MUX' && (
              <div className="field-stack">
                <label>入力数</label>
                <select
                  className="select-input"
                  value={selectedComp.props.muxInputs === 4 ? '4' : '2'}
                  onChange={(e) =>
                    onUpdateComponent(
                      selectedComp.id,
                      {},
                      { muxInputs: Number(e.target.value) as 2 | 4 },
                    )
                  }
                >
                  <option value="2">2:1 MUX</option>
                  <option value="4">4:1 MUX</option>
                </select>
                <label>選択線 (SEL) の位置</label>
                <select
                  className="select-input"
                  value={selectedComp.props.muxSelSide ?? 'bottom'}
                  onChange={(e) =>
                    onUpdateComponent(
                      selectedComp.id,
                      {},
                      { muxSelSide: e.target.value as 'bottom' | 'top' },
                    )
                  }
                >
                  <option value="bottom">下辺</option>
                  <option value="top">上辺</option>
                </select>
              </div>
            )}

            {selectedComp.type === 'IC_GENERIC' &&
              (() => {
                const icPins: CustomIcPinSpec[] =
                  selectedComp.props.icPins && selectedComp.props.icPins.length > 0
                    ? selectedComp.props.icPins
                    : DEFAULT_IC_PINS;
                const spiceText = selectedComp.props.spiceSubckt ?? '';
                const parsedLib = spiceText.trim() ? parseSpiceLibrary(spiceText) : null;
                const activeSubckt = parsedLib
                  ? ((selectedComp.props.spiceSubcktName
                      ? parsedLib.subckts.find(
                          (s) =>
                            s.name.toUpperCase() ===
                            selectedComp.props.spiceSubcktName!.toUpperCase(),
                        )
                      : undefined) ?? parsedLib.subckts[0])
                  : undefined;

                const updatePins = (nextPins: CustomIcPinSpec[]) => {
                  onUpdateComponent(selectedComp.id, {}, { icPins: nextPins });
                };

                const movePin = (idx: number, delta: -1 | 1) => {
                  const target = idx + delta;
                  if (target < 0 || target >= icPins.length) return;
                  const next = [...icPins];
                  const [moved] = next.splice(idx, 1);
                  next.splice(target, 0, moved);
                  updatePins(next);
                };

                const addPin = () => {
                  let n = icPins.length + 1;
                  while (icPins.some((p) => p.id === `p${n}`)) n++;
                  updatePins([
                    ...icPins,
                    { id: `p${n}`, name: `P${n}`, number: String(n), side: 'left' },
                  ]);
                };

                const applySpicePortsToPins = () => {
                  if (!activeSubckt || activeSubckt.ports.length === 0) return;
                  const total = activeSubckt.ports.length;
                  const leftCount = Math.ceil(total / 2);
                  const generated: CustomIcPinSpec[] = activeSubckt.ports.map((portName, i) => ({
                    id: `p${i + 1}`,
                    name: portName,
                    number: String(i + 1),
                    side: i < leftCount ? 'left' : 'right',
                  }));
                  onUpdateComponent(
                    selectedComp.id,
                    { value: activeSubckt.name },
                    {
                      icPins: generated,
                      spiceSubcktName: activeSubckt.name,
                      spicePinMap: generated.map((p) => p.id),
                    },
                  );
                };

                const handleSpiceFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const reader = new FileReader();
                  reader.onload = () => {
                    const text = typeof reader.result === 'string' ? reader.result : '';
                    if (!text.trim()) return;
                    const lib = parseSpiceLibrary(text);
                    const first = lib.subckts[0];
                    onUpdateComponent(selectedComp.id, first ? { value: first.name } : {}, {
                      spiceSubckt: text,
                      spiceSubcktName: first?.name,
                      spicePinMap: undefined,
                    });
                  };
                  reader.readAsText(file);
                  e.target.value = '';
                };

                return (
                  <>
                    <div className="field-stack">
                      <label>IC 本体サイズ (px)</label>
                      <div className="sim-two-col">
                        <label className="ic-size-label">
                          <span>幅</span>
                          <select
                            className="select-input"
                            value={selectedComp.props.icWidth ?? 0}
                            onChange={(e) =>
                              onUpdateComponent(
                                selectedComp.id,
                                {},
                                { icWidth: Number(e.target.value) || undefined },
                              )
                            }
                          >
                            <option value={0}>自動</option>
                            <option value={80}>80</option>
                            <option value={120}>120</option>
                            <option value={160}>160</option>
                            <option value={200}>200</option>
                            <option value={240}>240</option>
                          </select>
                        </label>
                        <label className="ic-size-label">
                          <span>高さ</span>
                          <select
                            className="select-input"
                            value={selectedComp.props.icHeight ?? 0}
                            onChange={(e) =>
                              onUpdateComponent(
                                selectedComp.id,
                                {},
                                { icHeight: Number(e.target.value) || undefined },
                              )
                            }
                          >
                            <option value={0}>自動</option>
                            <option value={80}>80</option>
                            <option value={120}>120</option>
                            <option value={160}>160</option>
                            <option value={200}>200</option>
                            <option value={240}>240</option>
                          </select>
                        </label>
                      </div>
                    </div>

                    <div className="field-stack">
                      <div className="ic-pin-hdr-row">
                        <label>ピン配置 ({icPins.length})</label>
                        <button
                          type="button"
                          className="ic-mini-btn"
                          onClick={addPin}
                          title="ピンを追加"
                        >
                          <Plus size={11} /> ピン追加
                        </button>
                      </div>
                      <div className="ic-pin-list">
                        {icPins.map((pin, idx) => (
                          <div key={pin.id} className="ic-pin-row">
                            <input
                              type="text"
                              className="ic-pin-num-input"
                              value={pin.number ?? ''}
                              placeholder="#"
                              title="ピン番号（任意）"
                              onChange={(e) => {
                                const next = icPins.map((p, i) =>
                                  i === idx ? { ...p, number: e.target.value } : p,
                                );
                                updatePins(next);
                              }}
                            />
                            <input
                              type="text"
                              className="ic-pin-name-input"
                              value={pin.name}
                              placeholder="ピン名"
                              onChange={(e) => {
                                const next = icPins.map((p, i) =>
                                  i === idx ? { ...p, name: e.target.value } : p,
                                );
                                updatePins(next);
                              }}
                            />
                            <select
                              className="ic-pin-side-select"
                              value={pin.side}
                              title="配置辺"
                              onChange={(e) => {
                                const next = icPins.map((p, i) =>
                                  i === idx ? { ...p, side: e.target.value as PinSide } : p,
                                );
                                updatePins(next);
                              }}
                            >
                              <option value="left">左</option>
                              <option value="right">右</option>
                              <option value="top">上</option>
                              <option value="bottom">下</option>
                            </select>
                            <button
                              type="button"
                              className="ic-pin-icon-btn"
                              disabled={idx === 0}
                              onClick={() => movePin(idx, -1)}
                              title="上へ移動"
                            >
                              <ArrowUp size={11} />
                            </button>
                            <button
                              type="button"
                              className="ic-pin-icon-btn"
                              disabled={idx === icPins.length - 1}
                              onClick={() => movePin(idx, 1)}
                              title="下へ移動"
                            >
                              <ArrowDown size={11} />
                            </button>
                            <button
                              type="button"
                              className="ic-pin-icon-btn danger"
                              disabled={icPins.length <= 1}
                              onClick={() => updatePins(icPins.filter((_, i) => i !== idx))}
                              title="ピンを削除"
                            >
                              <Trash2 size={11} />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>

                    <details
                      className="sim-inspector-box"
                      open={spiceBoxOpen}
                      onToggle={(e) => setSpiceBoxOpen(e.currentTarget.open)}
                    >
                      <summary>SPICE モデル (.SUBCKT / 任意)</summary>
                      <div className="sim-inspector-body">
                        <div className="sim-parsed-hint">
                          {!spiceText.trim()
                            ? '状態: ハイインピーダンス（未設定・全ピン開放 R = ∞）'
                            : activeSubckt
                              ? `読込済: ${activeSubckt.name} (${activeSubckt.ports.length}ポート / ${activeSubckt.elements.length}素子)`
                              : '.SUBCKT 定義が見つかりません（ハイインピーダンス開放 R = ∞ 扱い）'}
                        </div>

                        <div className="ic-spice-actions">
                          <input
                            ref={spiceFileInputRef}
                            type="file"
                            accept=".lib,.sub,.mod,.cir,.sp,.spice,.txt"
                            style={{ display: 'none' }}
                            onChange={handleSpiceFileUpload}
                          />
                          <button
                            type="button"
                            className="ic-mini-btn"
                            onClick={() => spiceFileInputRef.current?.click()}
                            title="SPICE .lib / .sub / .mod / .cir ファイルを読み込む"
                          >
                            <Upload size={11} /> ファイル読込
                          </button>
                          {activeSubckt && (
                            <button
                              type="button"
                              className="ic-mini-btn"
                              onClick={applySpicePortsToPins}
                              title=".SUBCKT のポート定義から IC ピンを自動生成"
                            >
                              ポートからピン生成
                            </button>
                          )}
                          <button
                            type="button"
                            className="ic-mini-btn danger"
                            disabled={
                              !spiceText &&
                              !selectedComp.props.spiceSubcktName &&
                              !selectedComp.props.spicePinMap
                            }
                            title="SPICE モデルとポート対応をクリアしてハイインピーダンス (R = ∞) に戻す"
                            onClick={() =>
                              onUpdateComponent(selectedComp.id, {}, resetGenericIcSpiceProps())
                            }
                          >
                            Hi-Z にリセット
                          </button>
                        </div>

                        {parsedLib && parsedLib.subckts.length > 1 && (
                          <label className="ic-size-label">
                            <span>使用 .SUBCKT</span>
                            <select
                              className="select-input"
                              value={activeSubckt?.name ?? ''}
                              onChange={(e) =>
                                onUpdateComponent(
                                  selectedComp.id,
                                  { value: e.target.value },
                                  { spiceSubcktName: e.target.value, spicePinMap: undefined },
                                )
                              }
                            >
                              {parsedLib.subckts.map((s) => (
                                <option key={s.name} value={s.name}>
                                  {s.name} ({s.ports.length}P)
                                </option>
                              ))}
                            </select>
                          </label>
                        )}

                        <textarea
                          className="ic-spice-textarea"
                          rows={5}
                          spellCheck={false}
                          placeholder={
                            '.SUBCKT MY_IC IN OUT GND\nR1 IN OUT 1k\nC1 OUT GND 1u\n.ENDS'
                          }
                          value={spiceText}
                          onChange={(e) =>
                            onUpdateComponent(
                              selectedComp.id,
                              {},
                              buildSpiceTextareaPropsPatch(e.target.value),
                            )
                          }
                        />

                        {activeSubckt && activeSubckt.ports.length > 0 && (
                          <div className="ic-spice-map">
                            <span className="ic-spice-map-hdr">SPICE ポート対応</span>
                            {activeSubckt.ports.map((portName, pIdx) => {
                              const currentPinId =
                                selectedComp.props.spicePinMap?.[pIdx] ??
                                icPins.find((p) => p.name.toUpperCase() === portName.toUpperCase())
                                  ?.id ??
                                icPins[pIdx]?.id ??
                                '';
                              return (
                                <div key={`${portName}-${pIdx}`} className="ic-spice-map-row">
                                  <span className="ic-spice-port-name">
                                    {pIdx + 1}. {portName}
                                  </span>
                                  <select
                                    className="ic-pin-side-select"
                                    value={currentPinId}
                                    onChange={(e) => {
                                      const nextMap = activeSubckt.ports.map((pn, i) => {
                                        if (i === pIdx) return e.target.value;
                                        return (
                                          selectedComp.props.spicePinMap?.[i] ??
                                          icPins.find(
                                            (p) => p.name.toUpperCase() === pn.toUpperCase(),
                                          )?.id ??
                                          icPins[i]?.id ??
                                          ''
                                        );
                                      });
                                      onUpdateComponent(
                                        selectedComp.id,
                                        {},
                                        { spicePinMap: nextMap },
                                      );
                                    }}
                                  >
                                    <option value="">(未接続)</option>
                                    {icPins.map((p) => (
                                      <option key={p.id} value={p.id}>
                                        {p.number ? `#${p.number} ` : ''}
                                        {p.name || p.id}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {activeSubckt && activeSubckt.warnings.length > 0 && (
                          <div className="ic-spice-warn">
                            {activeSubckt.warnings.slice(0, 3).map((w, i) => (
                              <div key={i}>⚠ {w}</div>
                            ))}
                          </div>
                        )}
                      </div>
                    </details>
                  </>
                );
              })()}

            {selectedComp.type === 'RTL_REG' && (
              <div className="field-stack">
                <label>追加端子</label>
                <label className="inline-check">
                  <input
                    type="checkbox"
                    checked={Boolean(selectedComp.props.regShowQn)}
                    onChange={(e) =>
                      onUpdateComponent(selectedComp.id, {}, { regShowQn: e.target.checked })
                    }
                  />
                  反転出力 (Q̄) を表示
                </label>
                <label className="inline-check">
                  <input
                    type="checkbox"
                    checked={Boolean(selectedComp.props.regShowReset)}
                    onChange={(e) =>
                      onUpdateComponent(selectedComp.id, {}, { regShowReset: e.target.checked })
                    }
                  />
                  リセット端子 (R) を表示
                </label>
                <label className="inline-check">
                  <input
                    type="checkbox"
                    checked={Boolean(selectedComp.props.regShowEnable)}
                    onChange={(e) =>
                      onUpdateComponent(selectedComp.id, {}, { regShowEnable: e.target.checked })
                    }
                  />
                  イネーブル端子 (EN) を表示
                </label>
              </div>
            )}

            {selectedComp.type === 'CTRL_SUM' && (
              <div className="field-stack">
                <label>加え合わせ点の見た目</label>
                <select
                  className="select-input"
                  value={selectedComp.props.sumStyle ?? 'plain'}
                  onChange={(e) =>
                    onUpdateComponent(
                      selectedComp.id,
                      {},
                      { sumStyle: e.target.value as 'plain' | 'cross' | 'shaded' },
                    )
                  }
                >
                  <option value="plain">白丸 + 矢印脇に +/− (JIS/標準)</option>
                  <option value="shaded">負入力の黒塗り象限 (JIS/教科書)</option>
                  <option value="cross">円内 × + 内側に +/− (Simulink風)</option>
                </select>
                <label className="inline-check">
                  <input
                    type="checkbox"
                    checked={selectedComp.props.sumShowArrows !== false}
                    onChange={(e) =>
                      onUpdateComponent(selectedComp.id, {}, { sumShowArrows: e.target.checked })
                    }
                  />
                  入力辺に矢印を表示
                </label>
                <label>各辺の役割・極性 (未接続の入力辺は自動非表示)</label>
                <div className="btn-row-2">
                  <select
                    className="select-input"
                    value={selectedComp.props.sumLeftSign ?? '+'}
                    onChange={(e) =>
                      onUpdateComponent(
                        selectedComp.id,
                        {},
                        { sumLeftSign: e.target.value as SumPortSign },
                      )
                    }
                    title="左端子の極性"
                  >
                    <option value="+">左: 入力 +</option>
                    <option value="-">左: 入力 −</option>
                    <option value="out">左: 出力</option>
                    <option value="none">左: なし</option>
                  </select>
                  <select
                    className="select-input"
                    value={selectedComp.props.sumRightSign ?? 'out'}
                    onChange={(e) =>
                      onUpdateComponent(
                        selectedComp.id,
                        {},
                        { sumRightSign: e.target.value as SumPortSign },
                      )
                    }
                    title="右端子の極性"
                  >
                    <option value="out">右: 出力</option>
                    <option value="+">右: 入力 +</option>
                    <option value="-">右: 入力 −</option>
                    <option value="none">右: なし</option>
                  </select>
                  <select
                    className="select-input"
                    value={selectedComp.props.sumTopSign ?? 'none'}
                    onChange={(e) =>
                      onUpdateComponent(
                        selectedComp.id,
                        {},
                        { sumTopSign: e.target.value as SumPortSign },
                      )
                    }
                    title="上端子の極性"
                  >
                    <option value="none">上: なし</option>
                    <option value="+">上: 入力 +</option>
                    <option value="-">上: 入力 −</option>
                    <option value="out">上: 出力</option>
                  </select>
                  <select
                    className="select-input"
                    value={selectedComp.props.sumBottomSign ?? '-'}
                    onChange={(e) =>
                      onUpdateComponent(
                        selectedComp.id,
                        {},
                        { sumBottomSign: e.target.value as SumPortSign },
                      )
                    }
                    title="下端子の極性"
                  >
                    <option value="none">下: なし</option>
                    <option value="+">下: 入力 +</option>
                    <option value="-">下: 入力 −</option>
                    <option value="out">下: 出力</option>
                  </select>
                </div>
              </div>
            )}

            {selectedComp.type === 'TEXT_LABEL' && (
              <div className="field-stack">
                <label>フォントサイズ ({selectedComp.props.fontSize ?? 14}px)</label>
                <input
                  type="range"
                  min={10}
                  max={28}
                  value={selectedComp.props.fontSize ?? 14}
                  onChange={(e) =>
                    onUpdateComponent(selectedComp.id, {}, { fontSize: Number(e.target.value) })
                  }
                />
              </div>
            )}

            {selectedComp.type === 'FRAME_BOX' && (
              <div className="field-stack">
                <div className="sim-two-col">
                  <div className="field-stack">
                    <label>幅 (px)</label>
                    <NumericDraftInput
                      value={selectedComp.props.frameWidth ?? 240}
                      min={60}
                      max={2000}
                      ariaLabel="枠線の幅"
                      onCommit={(v) =>
                        onUpdateComponent(
                          selectedComp.id,
                          {},
                          { frameWidth: Math.round(v / 10) * 10 },
                        )
                      }
                    />
                  </div>
                  <div className="field-stack">
                    <label>高さ (px)</label>
                    <NumericDraftInput
                      value={selectedComp.props.frameHeight ?? 160}
                      min={40}
                      max={1600}
                      ariaLabel="枠線の高さ"
                      onCommit={(v) =>
                        onUpdateComponent(
                          selectedComp.id,
                          {},
                          { frameHeight: Math.round(v / 10) * 10 },
                        )
                      }
                    />
                  </div>
                </div>
                <label>枠線の種類</label>
                <select
                  className="select-input"
                  value={selectedComp.props.frameLineStyle ?? 'dashed'}
                  onChange={(e) =>
                    onUpdateComponent(
                      selectedComp.id,
                      {},
                      { frameLineStyle: e.target.value as WireLineStyle },
                    )
                  }
                >
                  <option value="solid">実線 (Solid)</option>
                  <option value="dashed">破線 (Dashed)</option>
                  <option value="dotted">点線 (Dotted)</option>
                </select>
                <label>角丸 ({selectedComp.props.frameRadius ?? 6}px)</label>
                <input
                  type="range"
                  min={0}
                  max={24}
                  step={2}
                  value={selectedComp.props.frameRadius ?? 6}
                  onChange={(e) =>
                    onUpdateComponent(selectedComp.id, {}, { frameRadius: Number(e.target.value) })
                  }
                />
                <label>見出し位置</label>
                <select
                  className="select-input"
                  value={selectedComp.props.frameTitlePosition ?? 'top-left'}
                  onChange={(e) =>
                    onUpdateComponent(
                      selectedComp.id,
                      {},
                      {
                        frameTitlePosition: e.target.value as
                          | 'top-left'
                          | 'top-center'
                          | 'bottom-left'
                          | 'hidden',
                      },
                    )
                  }
                >
                  <option value="top-left">左上</option>
                  <option value="top-center">上中央</option>
                  <option value="bottom-left">左下</option>
                  <option value="hidden">非表示</option>
                </select>
                <label>見出しフォントサイズ ({selectedComp.props.fontSize ?? 12}px)</label>
                <input
                  type="range"
                  min={10}
                  max={24}
                  value={selectedComp.props.fontSize ?? 12}
                  onChange={(e) =>
                    onUpdateComponent(selectedComp.id, {}, { fontSize: Number(e.target.value) })
                  }
                />
              </div>
            )}

            {/* Per-component Standard Override */}
            <div className="field-stack">
              <label>記号規格の上書き (任意)</label>
              <select
                className="select-input"
                value={selectedComp.props.standardOverride ?? ''}
                onChange={(e) =>
                  onUpdateComponent(
                    selectedComp.id,
                    {},
                    {
                      standardOverride: e.target.value
                        ? (e.target.value as SymbolStandard)
                        : undefined,
                    },
                  )
                }
              >
                <option value="">全体設定 ({STANDARD_LABELS[project.settings.standard]})</option>
                {(Object.keys(STANDARD_LABELS) as SymbolStandard[]).map((k) => (
                  <option key={k} value={k}>
                    {STANDARD_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>

            {/* Collapsible Simulation Parameters (Stage 2A) */}
            {(() => {
              const t = selectedComp.type;
              const isSource =
                t === 'DC_VOLTAGE' ||
                t === 'BATTERY' ||
                t === 'AC_VOLTAGE' ||
                t === 'PULSE_SOURCE' ||
                t === 'CURRENT_SOURCE';
              const isPort = t === 'PORT';
              const isVcc = t === 'VCC';
              const isPot = t === 'POTENTIOMETER';
              const isOpamp = t === 'OPAMP' || t === 'COMPARATOR';
              const isZener = t === 'ZENER_DIODE';
              const isMosfet = t === 'MOSFET_N' || t === 'MOSFET_P';
              const isBjt = t === 'BJT_NPN' || t === 'BJT_PNP';
              const isLogicGate = t.startsWith('LOGIC_');
              const isCtrlGain = t === 'CTRL_GAIN' || t === 'CTRL_INTEGRATOR';
              const isCtrlBlock = t === 'CTRL_BLOCK';
              const isCtrlSat = t === 'CTRL_SATURATION';
              const isPassive =
                t === 'RESISTOR' ||
                t === 'VARIABLE_RESISTOR' ||
                t === 'TRIMMER_RESISTOR' ||
                t === 'CAPACITOR' ||
                t === 'CAPACITOR_POL' ||
                t === 'INDUCTOR' ||
                t === 'INDUCTOR_CORE';
              if (
                !isSource &&
                !isPort &&
                !isVcc &&
                !isPot &&
                !isOpamp &&
                !isPassive &&
                !isZener &&
                !isMosfet &&
                !isBjt &&
                !isLogicGate &&
                !isCtrlGain &&
                !isCtrlBlock &&
                !isCtrlSat
              ) {
                return null;
              }

              const sim = selectedComp.props.sim ?? {};
              const patchSim = (patch: Partial<ComponentSimParams>) => {
                onUpdateComponent(selectedComp.id, {}, { sim: { ...sim, ...patch } });
              };
              const parsed = parseEngineeringValue(selectedComp.value);
              const unit = t.includes('CAPACITOR')
                ? 'F'
                : t.includes('INDUCTOR')
                  ? 'H'
                  : t === 'CURRENT_SOURCE'
                    ? 'A'
                    : isSource || isVcc || isPort
                      ? 'V'
                      : 'Ω';
              const defaultWf: SourceWaveform =
                t === 'AC_VOLTAGE' ? 'sine' : t === 'PULSE_SOURCE' ? 'pulse' : 'dc';
              const activeWf: SourceWaveform = sim.waveform ?? defaultWf;
              const portMode: PortSimMode = sim.portMode ?? 'probe';

              return (
                <details className="sim-inspector-box" open={simActive}>
                  <summary>シミュレーション設定</summary>
                  <div className="sim-inspector-body">
                    {isPassive && (
                      <div className="sim-parsed-hint">
                        解析値:{' '}
                        <strong>
                          {parsed !== null ? formatEngineeringValue(parsed, unit) : '既定値を使用'}
                        </strong>
                      </div>
                    )}

                    {isPort && (
                      <div className="field-stack">
                        <label>端子の役割</label>
                        <select
                          className="select-input"
                          value={portMode}
                          onChange={(e) => patchSim({ portMode: e.target.value as PortSimMode })}
                        >
                          <option value="probe">観測プローブ (出力端子)</option>
                          <option value="source">仮想入力源 (対 GND 電源)</option>
                        </select>
                      </div>
                    )}

                    {isVcc && (
                      <div className="field-stack">
                        <label>電源電圧 (V)</label>
                        <NumericDraftInput
                          value={sim.dcValue ?? parsed ?? 5}
                          allowEngineering
                          ariaLabel="電源電圧 (V)"
                          onCommit={(v) => patchSim({ dcValue: v })}
                        />
                      </div>
                    )}

                    {(isSource || (isPort && portMode === 'source')) && (
                      <>
                        <div className="field-stack">
                          <label>波形タイプ</label>
                          <select
                            className="select-input"
                            value={activeWf}
                            onChange={(e) =>
                              patchSim({ waveform: e.target.value as SourceWaveform })
                            }
                          >
                            <option value="dc">直流 (DC)</option>
                            <option value="sine">正弦波 (Sine)</option>
                            <option value="pulse">矩形波 / ステップ (Pulse)</option>
                          </select>
                        </div>

                        {activeWf === 'dc' && (
                          <div className="field-stack">
                            <label>直流値 ({unit})</label>
                            <NumericDraftInput
                              value={sim.dcValue ?? parsed ?? (unit === 'A' ? 0.001 : 5)}
                              allowEngineering
                              ariaLabel={`直流値 (${unit})`}
                              onCommit={(v) => patchSim({ dcValue: v })}
                            />
                          </div>
                        )}

                        {activeWf === 'sine' && (
                          <div className="sim-two-col">
                            <div className="field-stack">
                              <label>振幅 ({unit})</label>
                              <NumericDraftInput
                                value={sim.amplitude ?? 1}
                                min={0}
                                allowEngineering
                                placeholder="例: 1, 500m"
                                ariaLabel={`振幅 (${unit})`}
                                onCommit={(v) => patchSim({ amplitude: v })}
                              />
                            </div>
                            <div className="field-stack">
                              <label>周波数 (Hz)</label>
                              <NumericDraftInput
                                value={sim.frequency ?? 1000}
                                min={1e-3}
                                max={1e12}
                                allowEngineering
                                placeholder="例: 1k, 10M, 1G"
                                title="数値または接頭辞付き (k, M, G) で入力可能"
                                ariaLabel="周波数 (Hz)"
                                onCommit={(v) => patchSim({ frequency: v })}
                              />
                            </div>
                          </div>
                        )}

                        {activeWf === 'pulse' && (
                          <div className="sim-two-col">
                            <div className="field-stack">
                              <label>Low ({unit})</label>
                              <NumericDraftInput
                                value={sim.pulseLow ?? 0}
                                allowEngineering
                                ariaLabel={`Low (${unit})`}
                                onCommit={(v) => patchSim({ pulseLow: v })}
                              />
                            </div>
                            <div className="field-stack">
                              <label>High ({unit})</label>
                              <NumericDraftInput
                                value={sim.pulseHigh ?? 5}
                                allowEngineering
                                ariaLabel={`High (${unit})`}
                                onCommit={(v) => patchSim({ pulseHigh: v })}
                              />
                            </div>
                            <div className="field-stack">
                              <label>周波数 (Hz)</label>
                              <NumericDraftInput
                                value={sim.frequency ?? 1000}
                                min={1e-3}
                                max={1e12}
                                allowEngineering
                                placeholder="例: 1k, 10M, 1G"
                                ariaLabel="パルス周波数 (Hz)"
                                onCommit={(v) => patchSim({ frequency: v })}
                              />
                            </div>
                            <div className="field-stack">
                              <label>Duty (0–1)</label>
                              <NumericDraftInput
                                value={sim.dutyCycle ?? 0.5}
                                min={0.05}
                                max={0.95}
                                ariaLabel="デューティ比"
                                onCommit={(v) => patchSim({ dutyCycle: v })}
                              />
                            </div>
                          </div>
                        )}

                        <div className="field-stack">
                          <label>AC 小信号振幅 ({unit})</label>
                          <NumericDraftInput
                            value={sim.acMagnitude ?? (t === 'AC_VOLTAGE' || isPort ? 1 : 0)}
                            min={0}
                            allowEngineering
                            ariaLabel={`AC 小信号振幅 (${unit})`}
                            onCommit={(v) => patchSim({ acMagnitude: v })}
                          />
                        </div>
                      </>
                    )}

                    {isPot && (
                      <div className="field-stack">
                        <label>
                          ワイパー位置 ({Math.round((sim.wiperPosition ?? 0.5) * 100)}%)
                        </label>
                        <input
                          type="range"
                          min={0.05}
                          max={0.95}
                          step={0.05}
                          value={sim.wiperPosition ?? 0.5}
                          onChange={(e) => patchSim({ wiperPosition: Number(e.target.value) })}
                        />
                      </div>
                    )}

                    {isOpamp && (
                      <>
                        <div className="field-stack">
                          <label>開ループゲイン (A_OL)</label>
                          <input
                            type="number"
                            className="text-input"
                            min={10}
                            step={10000}
                            value={sim.openLoopGain ?? (t === 'COMPARATOR' ? 1e5 : 1e6)}
                            onChange={(e) =>
                              patchSim({
                                openLoopGain: Math.max(10, Number(e.target.value) || 1e6),
                              })
                            }
                          />
                        </div>
                        <div className="sim-two-col">
                          <div className="field-stack">
                            <label>上限レール (V)</label>
                            <input
                              type="number"
                              className="text-input"
                              placeholder={t === 'COMPARATOR' ? '5' : '理想(無制限)'}
                              step={0.5}
                              value={sim.railHigh ?? (t === 'COMPARATOR' ? 5 : '')}
                              onChange={(e) =>
                                patchSim({
                                  railHigh:
                                    e.target.value === '' ? undefined : Number(e.target.value),
                                })
                              }
                            />
                          </div>
                          <div className="field-stack">
                            <label>下限レール (V)</label>
                            <input
                              type="number"
                              className="text-input"
                              placeholder={t === 'COMPARATOR' ? '0' : '理想(無制限)'}
                              step={0.5}
                              value={sim.railLow ?? (t === 'COMPARATOR' ? 0 : '')}
                              onChange={(e) =>
                                patchSim({
                                  railLow:
                                    e.target.value === '' ? undefined : Number(e.target.value),
                                })
                              }
                            />
                          </div>
                        </div>
                      </>
                    )}

                    {isZener && (
                      <div className="field-stack">
                        <label>ツェナー電圧 V_Z (V)</label>
                        <input
                          type="number"
                          className="text-input"
                          min={0.5}
                          step={0.1}
                          value={sim.zenerVoltage ?? parsed ?? 5.1}
                          onChange={(e) =>
                            patchSim({ zenerVoltage: Math.max(0.5, Number(e.target.value) || 5.1) })
                          }
                        />
                      </div>
                    )}

                    {isMosfet && (
                      <div className="sim-two-col">
                        <div className="field-stack">
                          <label>閾値 |V_th| (V)</label>
                          <input
                            type="number"
                            className="text-input"
                            min={0.1}
                            step={0.1}
                            value={sim.mosVth ?? 1.0}
                            onChange={(e) =>
                              patchSim({ mosVth: Math.max(0.1, Number(e.target.value) || 1.0) })
                            }
                          />
                        </div>
                        <div className="field-stack">
                          <label>k (mA/V²)</label>
                          <input
                            type="number"
                            className="text-input"
                            min={0.01}
                            step={0.5}
                            value={Number(((sim.mosKp ?? 2e-3) * 1000).toFixed(3))}
                            onChange={(e) =>
                              patchSim({
                                mosKp: Math.max(0.01, Number(e.target.value) || 2) / 1000,
                              })
                            }
                          />
                        </div>
                      </div>
                    )}

                    {isBjt && (
                      <div className="field-stack">
                        <label>電流増幅率 β (h_FE)</label>
                        <input
                          type="number"
                          className="text-input"
                          min={5}
                          step={10}
                          value={sim.bjtBeta ?? 100}
                          onChange={(e) =>
                            patchSim({ bjtBeta: Math.max(5, Number(e.target.value) || 100) })
                          }
                        />
                      </div>
                    )}

                    {isLogicGate && (
                      <>
                        <div className="sim-two-col">
                          <div className="field-stack">
                            <label>HIGH 電圧 V_H (V)</label>
                            <input
                              type="number"
                              className="text-input"
                              step={0.5}
                              value={sim.logicVHigh ?? 5}
                              onChange={(e) => patchSim({ logicVHigh: Number(e.target.value) })}
                            />
                          </div>
                          <div className="field-stack">
                            <label>LOW 電圧 V_L (V)</label>
                            <input
                              type="number"
                              className="text-input"
                              step={0.5}
                              value={sim.logicVLow ?? 0}
                              onChange={(e) => patchSim({ logicVLow: Number(e.target.value) })}
                            />
                          </div>
                        </div>
                        <div className="sim-two-col">
                          <div className="field-stack">
                            <label>閾値 V_th (V)</label>
                            <input
                              type="number"
                              className="text-input"
                              step={0.1}
                              value={
                                sim.logicThreshold ??
                                0.5 * ((sim.logicVHigh ?? 5) + (sim.logicVLow ?? 0))
                              }
                              onChange={(e) =>
                                patchSim({
                                  logicThreshold:
                                    e.target.value === '' ? undefined : Number(e.target.value),
                                })
                              }
                            />
                          </div>
                          <div className="field-stack">
                            <label>出力抵抗 R_out (Ω)</label>
                            <input
                              type="number"
                              className="text-input"
                              min={1}
                              step={10}
                              value={sim.logicRout ?? 50}
                              onChange={(e) =>
                                patchSim({ logicRout: Math.max(1, Number(e.target.value) || 50) })
                              }
                            />
                          </div>
                        </div>
                      </>
                    )}

                    {isCtrlGain && (
                      <div className="field-stack">
                        <label>
                          {t === 'CTRL_INTEGRATOR' ? '積分ゲイン K (K/s)' : '比例ゲイン K'}
                        </label>
                        <input
                          type="number"
                          className="text-input"
                          step={0.5}
                          value={sim.ctrlGain ?? parsed ?? 1}
                          onChange={(e) =>
                            patchSim({
                              ctrlGain: e.target.value === '' ? undefined : Number(e.target.value),
                            })
                          }
                        />
                      </div>
                    )}

                    {isCtrlBlock && (
                      <>
                        <div className="field-stack">
                          <label>伝達関数 分子係数 (s 降順, 例: 2, 8)</label>
                          <input
                            type="text"
                            className="text-input"
                            placeholder="空欄時はラベルから自動解析"
                            value={sim.ctrlNum ?? ''}
                            onChange={(e) =>
                              patchSim({
                                ctrlNum: e.target.value.trim() ? e.target.value : undefined,
                              })
                            }
                          />
                        </div>
                        <div className="field-stack">
                          <label>伝達関数 分母係数 (s 降順, 例: 1, 4, 100)</label>
                          <input
                            type="text"
                            className="text-input"
                            placeholder="空欄時はラベルから自動解析"
                            value={sim.ctrlDen ?? ''}
                            onChange={(e) =>
                              patchSim({
                                ctrlDen: e.target.value.trim() ? e.target.value : undefined,
                              })
                            }
                          />
                        </div>
                      </>
                    )}

                    {isCtrlSat && (
                      <div className="sim-two-col">
                        <div className="field-stack">
                          <label>下限 Min</label>
                          <input
                            type="number"
                            className="text-input"
                            step={0.5}
                            value={sim.ctrlSatMin ?? -1}
                            onChange={(e) => patchSim({ ctrlSatMin: Number(e.target.value) })}
                          />
                        </div>
                        <div className="field-stack">
                          <label>上限 Max</label>
                          <input
                            type="number"
                            className="text-input"
                            step={0.5}
                            value={sim.ctrlSatMax ?? 1}
                            onChange={(e) => patchSim({ ctrlSatMax: Number(e.target.value) })}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </details>
              );
            })()}

            {/* Compatible Replacement */}
            {(() => {
              const repls = getCompatibleReplacementTypes(selectedComp.type);
              if (repls.length === 0) return null;
              return (
                <div className="field-stack">
                  <label>パーツ差し替え (配線維持)</label>
                  <select
                    className="select-input"
                    value=""
                    onChange={(e) => {
                      if (e.target.value) {
                        onReplaceComponent(selectedComp.id, e.target.value as ComponentType);
                      }
                    }}
                  >
                    <option value="">別の互換素子へ差し替え...</option>
                    {repls.map((t) => (
                      <option key={t} value={t}>
                        {COMPONENT_CATALOG[t].name}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })()}

            <div className="inspector-actions">
              <button className="mini-btn" onClick={() => onDeleteSelection(true)}>
                配線を残して削除
              </button>
              <button className="mini-btn danger-btn" onClick={() => onDeleteSelection(false)}>
                <Trash2 size={13} /> 削除
              </button>
            </div>
          </div>
        )}

        {selectedWire && (
          <div className="inspector-section">
            <div className="inspector-badge-row">
              <span className="inspector-type-badge">WIRE</span>
              <span className="inspector-type-name">配線プロパティ</span>
            </div>

            <div className="field-stack">
              <label>ネットラベル (数式対応)</label>
              <input
                className="text-input"
                value={selectedWire.netLabel ?? ''}
                placeholder="例: V_A, I_1, E(s)"
                onChange={(e) => onUpdateWire(selectedWire.id, { netLabel: e.target.value })}
              />
            </div>

            <div className="field-stack">
              <label>線種 (実線 / 破線 / 点線)</label>
              <select
                className="select-input"
                value={selectedWire.lineStyle ?? 'solid'}
                onChange={(e) =>
                  onUpdateWire(selectedWire.id, {
                    lineStyle: e.target.value as WireLineStyle,
                  })
                }
              >
                <option value="solid">実線 (標準)</option>
                <option value="dashed">破線 (省略・補助線)</option>
                <option value="dotted">点線 (省略)</option>
              </select>
            </div>

            <div className="field-stack">
              <label>電流・信号方向矢印</label>
              <select
                className="select-input"
                value={selectedWire.arrow ?? 'none'}
                onChange={(e) =>
                  onUpdateWire(selectedWire.id, {
                    arrow: e.target.value as 'none' | 'forward' | 'backward',
                  })
                }
              >
                <option value="none">なし</option>
                <option value="forward">順方向 (→)</option>
                <option value="backward">逆方向 (←)</option>
              </select>
            </div>

            <div className="inspector-actions">
              <button className="mini-btn" onClick={() => onRerouteWire(selectedWire.id)}>
                <RefreshCw size={13} /> 自動再レイアウト
              </button>
              <button className="mini-btn danger-btn" onClick={() => onDeleteSelection(false)}>
                <Trash2 size={13} /> 削除
              </button>
            </div>
          </div>
        )}

        {totalSelected > 1 && (
          <div className="inspector-section">
            <div className="inspector-badge-row">
              <span className="inspector-type-badge">MULTI</span>
              <span className="inspector-type-name">
                {selectedComponentIds.size} 素子 / {selectedWireIds.size} 配線を選択中
              </span>
            </div>
            <div className="btn-row-3">
              <button className="mini-btn" onClick={onRotateSelected}>
                <RotateCw size={13} /> 回転
              </button>
              <button className="mini-btn" onClick={() => onFlipSelected('x')}>
                <FlipHorizontal2 size={13} /> 左右
              </button>
              <button className="mini-btn" onClick={() => onFlipSelected('y')}>
                <FlipVertical2 size={13} /> 上下
              </button>
            </div>
            {selectedWireIds.size > 0 && (
              <div className="field-stack">
                <label>選択中の配線の線種を一括変更</label>
                <div className="btn-row-3">
                  <button
                    className="mini-btn"
                    onClick={() => onUpdateWire(selectedWireIds, { lineStyle: 'solid' })}
                  >
                    実線
                  </button>
                  <button
                    className="mini-btn"
                    onClick={() => onUpdateWire(selectedWireIds, { lineStyle: 'dashed' })}
                  >
                    破線
                  </button>
                  <button
                    className="mini-btn"
                    onClick={() => onUpdateWire(selectedWireIds, { lineStyle: 'dotted' })}
                  >
                    点線
                  </button>
                </div>
              </div>
            )}
            <button className="mini-btn danger-btn" onClick={() => onDeleteSelection(false)}>
              <Trash2 size={13} /> 選択をすべて削除
            </button>
          </div>
        )}

        {totalSelected === 0 && sheet && (
          <div className="inspector-section">
            <div className="inspector-badge-row">
              <span className="inspector-type-badge">SHEET</span>
              <span className="inspector-type-name">シート情報</span>
            </div>

            <div className="field-stack">
              <label>シート名</label>
              <input
                className="text-input"
                value={sheet.name}
                onChange={(e) => onRenameSheet(sheet.id, e.target.value)}
              />
            </div>

            <div className="stats-grid">
              <div className="stat-card">
                <div className="stat-val">{sheet.components.length}</div>
                <div className="stat-lbl">配置素子</div>
              </div>
              <div className="stat-card">
                <div className="stat-val">{sheet.wires.length}</div>
                <div className="stat-lbl">配線数</div>
              </div>
            </div>

            <div className="field-stack">
              <label className="inline-check">
                <input
                  type="checkbox"
                  checked={project.settings.showPinDots}
                  onChange={onToggleShowPinDots}
                />
                編集中に端子ガイド点を表示
              </label>
            </div>

            <div className="inspector-tip">
              <strong>操作ヒント:</strong>
              <ul>
                <li>端子をクリック → 別の端子または配線上でクリックして直交接続</li>
                <li>配線は常に角ばった 90° で描画・出力されます</li>
                <li>
                  <code>R_1</code>, <code>V_&#123;DD&#125;</code>, <code>10k\Omega</code>{' '}
                  で数式ラベル
                </li>
                <li>選択した配線の線分や角をドラッグして手動微調整できます</li>
              </ul>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
