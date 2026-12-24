import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Crop,
  Download,
  FileCode2,
  Image as ImageIcon,
  RotateCcw,
  X,
} from 'lucide-react';
import { STANDARD_LABELS } from '../core/catalog';
import { exportSheetToCircuiTikz } from '../core/exporters/circuitikz';
import {
  applyCropPreviewDrag,
  computeExportPreviewSize,
  exportSheetToCropPreviewSvg,
  exportSheetToSvg,
  resolveExportModalViewport,
} from '../core/exporters/svg';
import { exportSheetToTypst } from '../core/exporters/typst';
import {
  CrossingStyle,
  ExportAspectFitMode,
  ExportAspectRatio,
  ProjectSettings,
  SheetDocument,
  SvgExportOptions,
  SymbolStandard,
} from '../core/types';

type ExportTab = 'svg' | 'circuitikz' | 'typst';

interface ExportModalProps {
  sheet: SheetDocument;
  settings: ProjectSettings;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

const ASPECT_RATIO_OPTIONS: Array<{ value: ExportAspectRatio; label: string }> = [
  { value: 'auto', label: '自動 (回路にフィット)' },
  { value: '16:9', label: '16:9 (ワイドスライド)' },
  { value: '4:3', label: '4:3 (標準スライド / 図版)' },
  { value: '3:2', label: '3:2 (横長図版)' },
  { value: '1:1', label: '1:1 (正方形)' },
  { value: '4:5', label: '4:5 (縦長)' },
  { value: '3:4', label: '3:4 (縦長レポート)' },
  { value: 'custom', label: 'カスタム比率...' },
];

export const ExportModal: React.FC<ExportModalProps> = ({ sheet, settings, onClose, onNotify }) => {
  const [tab, setTab] = useState<ExportTab>('svg');
  const [standard, setStandard] = useState<SymbolStandard>(settings.standard);
  const [transparentBg, setTransparentBg] = useState(false);
  const [crossingStyle, setCrossingStyle] = useState<CrossingStyle>(settings.crossingStyle);
  const [fontFamily, setFontFamily] = useState<'serif' | 'sans'>('serif');
  const [strokeWidth, setStrokeWidth] = useState(1.75);
  const [padding, setPadding] = useState(24);
  const [pngScale, setPngScale] = useState(3);
  const [aspectRatio, setAspectRatio] = useState<ExportAspectRatio>('auto');
  const [customAspectW, setCustomAspectW] = useState(16);
  const [customAspectH, setCustomAspectH] = useState(9);
  const [aspectFitMode, setAspectFitMode] = useState<ExportAspectFitMode>('crop');
  const [cropZoom, setCropZoom] = useState(1);
  const [cropOffset, setCropOffset] = useState({ x: 0, y: 0 });
  const [standaloneCode, setStandaloneCode] = useState(true);
  const [unitScaleCm, setUnitScaleCm] = useState(1);
  const [copied, setCopied] = useState(false);

  const modalRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const controlsRef = useRef<HTMLDivElement | null>(null);
  const metaRef = useRef<HTMLDivElement | null>(null);
  const footerRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const previewRef = useRef<HTMLDivElement | null>(null);
  const [stageBounds, setStageBounds] = useState<{ maxW: number; maxH: number }>({
    maxW: 854,
    maxH: 520,
  });
  const dragRef = useRef<{
    startClientX: number;
    startClientY: number;
    startOffX: number;
    startOffY: number;
    scalePerPx: number;
  } | null>(null);

  const svgExportOpts = useMemo<Partial<SvgExportOptions>>(
    () => ({
      standard,
      transparentBackground: transparentBg,
      backgroundColor: '#ffffff',
      strokeColor: '#000000',
      strokeWidth,
      padding,
      crossingStyle,
      fontFamily,
      scale: 1,
      aspectRatio,
      customAspectWidth: customAspectW,
      customAspectHeight: customAspectH,
      aspectFitMode,
      cropOffsetX: cropOffset.x,
      cropOffsetY: cropOffset.y,
      cropZoom,
    }),
    [
      standard,
      transparentBg,
      strokeWidth,
      padding,
      crossingStyle,
      fontFamily,
      aspectRatio,
      customAspectW,
      customAspectH,
      aspectFitMode,
      cropOffset.x,
      cropOffset.y,
      cropZoom,
    ],
  );

  const svgOutput = useMemo(() => exportSheetToSvg(sheet, svgExportOpts), [sheet, svgExportOpts]);

  const previewBundle = useMemo(
    () => exportSheetToCropPreviewSvg(sheet, svgExportOpts),
    [sheet, svgExportOpts],
  );

  const tikzOutput = useMemo(
    () =>
      exportSheetToCircuiTikz(sheet, {
        standard,
        standalone: standaloneCode,
        crossingStyle,
        unitScaleCm,
      }),
    [sheet, standard, standaloneCode, crossingStyle, unitScaleCm],
  );

  const typstOutput = useMemo(
    () =>
      exportSheetToTypst(sheet, {
        standard,
        standalone: standaloneCode,
        crossingStyle,
        unitScaleCm,
      }),
    [sheet, standard, standaloneCode, crossingStyle, unitScaleCm],
  );

  const safeSheetName = (sheet.name || 'circuit').replace(
    /[^\w\u3040-\u30ff\u4e00-\u9fff-]+/g,
    '_',
  );

  const activeText = tab === 'svg' ? svgOutput : tab === 'circuitikz' ? tikzOutput : typstOutput;
  const copyCodeLabel =
    tab === 'svg' ? 'SVGコード' : tab === 'circuitikz' ? 'LaTeXコード' : 'Typstコード';
  const isCropDraggable = aspectRatio !== 'auto' && aspectFitMode === 'crop';
  const isCropModified = cropOffset.x !== 0 || cropOffset.y !== 0 || cropZoom !== 1;

  const handlePreviewPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isCropDraggable) return;
    const svgEl = previewRef.current?.querySelector('svg');
    if (!svgEl) return;
    const rect = svgEl.getBoundingClientRect();
    const vbW = previewBundle.previewViewBox.width;
    const scalePerPx = rect.width > 0 ? vbW / rect.width : 1;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startClientX: e.clientX,
      startClientY: e.clientY,
      startOffX: cropOffset.x,
      startOffY: cropOffset.y,
      scalePerPx,
    };
  };

  const handlePreviewPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    setCropOffset(
      applyCropPreviewDrag(
        { x: drag.startOffX, y: drag.startOffY },
        e.clientX - drag.startClientX,
        e.clientY - drag.startClientY,
        drag.scalePerPx,
      ),
    );
  };

  const handlePreviewPointerUp = () => {
    dragRef.current = null;
  };

  const resetCropFrame = () => {
    setCropOffset({ x: 0, y: 0 });
    setCropZoom(1);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeText);
      setCopied(true);
      onNotify(`${copyCodeLabel}をクリップボードへコピーしました`);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      onNotify('コピーに失敗しました');
    }
  };

  const downloadText = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    onNotify(`${filename} をダウンロードしました`);
  };

  const handleDownloadPng = () => {
    const svgBlob = new Blob([svgOutput], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(img.width * pngScale);
      canvas.height = Math.ceil(img.height * pngScale);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        if (!transparentBg) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        ctx.scale(pngScale, pngScale);
        ctx.drawImage(img, 0, 0);
        canvas.toBlob((blob) => {
          if (!blob) return;
          const pngUrl = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = pngUrl;
          a.download = `${safeSheetName}_${pngScale}x.png`;
          a.click();
          URL.revokeObjectURL(pngUrl);
          onNotify(`${safeSheetName}_${pngScale}x.png を書き出しました`);
        }, 'image/png');
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const recomputeStageBounds = useCallback(() => {
    if (typeof window === 'undefined') return;
    // Use the unzoomed layout viewport (never visualViewport) so pinch-zoom
    // enlarges the existing modal UI instead of shrinking the preview to fit.
    const { width: vw, height: vh } = resolveExportModalViewport({
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      clientWidth: document.documentElement?.clientWidth,
      clientHeight: document.documentElement?.clientHeight,
    });
    const modalMaxH = vh - 34; // backdrop padding (16 * 2) + modal border (2)
    const headerH = headerRef.current?.offsetHeight ?? 45;
    const tabsH = tabsRef.current?.offsetHeight ?? 48;
    const controlsH = controlsRef.current?.offsetHeight ?? 48;
    const metaH = metaRef.current?.offsetHeight ?? 28;
    const footerH = footerRef.current?.offsetHeight ?? 52;
    // .export-body vertical padding (32) + wrapper gap (8) + .svg-preview-stage padding & border (34) + 2px safety margin
    const chromeH = headerH + tabsH + controlsH + metaH + footerH + 76;
    const nextMaxH = Math.max(140, Math.floor(modalMaxH - chromeH));

    const bodyW = bodyRef.current?.clientWidth ?? Math.min(920, vw * 0.95);
    // .export-body horizontal padding (32) + .svg-preview-stage horizontal padding & border (34)
    const nextMaxW = Math.max(160, Math.floor(bodyW - 66));

    setStageBounds((prev) =>
      Math.abs(prev.maxW - nextMaxW) >= 1 || Math.abs(prev.maxH - nextMaxH) >= 1
        ? { maxW: nextMaxW, maxH: nextMaxH }
        : prev,
    );
  }, []);

  useLayoutEffect(() => {
    if (tab !== 'svg') return;
    recomputeStageBounds();
    const ro =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(recomputeStageBounds) : null;
    if (ro) {
      for (const el of [
        modalRef.current,
        controlsRef.current,
        metaRef.current,
        footerRef.current,
      ]) {
        if (el) ro.observe(el);
      }
    }
    window.addEventListener('resize', recomputeStageBounds);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', recomputeStageBounds);
    };
  }, [tab, aspectRatio, aspectFitMode, cropZoom, cropOffset.x, cropOffset.y, recomputeStageBounds]);

  const previewSize = useMemo(
    () =>
      computeExportPreviewSize(
        previewBundle.previewViewBox.width,
        previewBundle.previewViewBox.height,
        stageBounds.maxW,
        stageBounds.maxH,
      ),
    [
      previewBundle.previewViewBox.width,
      previewBundle.previewViewBox.height,
      stageBounds.maxW,
      stageBounds.maxH,
    ],
  );

  const exportW = Math.round(previewBundle.framing.exportBox.width);
  const exportH = Math.round(previewBundle.framing.exportBox.height);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div ref={modalRef} className="modal-card export-modal" onClick={(e) => e.stopPropagation()}>
        <div ref={headerRef} className="modal-header">
          <div className="modal-title-group">
            <Download size={16} className="accent-amber" />
            <h3>回路図エクスポート — {sheet.name}</h3>
          </div>
          <button className="icon-btn compact" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div ref={tabsRef} className="export-tabs">
          <button
            className={`export-tab ${tab === 'svg' ? 'active' : ''}`}
            onClick={() => setTab('svg')}
          >
            <ImageIcon size={14} /> SVG / PNG (報告書・スライド)
          </button>
          <button
            className={`export-tab ${tab === 'circuitikz' ? 'active' : ''}`}
            onClick={() => setTab('circuitikz')}
          >
            <FileCode2 size={14} /> LaTeX (CircuiTikZ)
          </button>
          <button
            className={`export-tab ${tab === 'typst' ? 'active' : ''}`}
            onClick={() => setTab('typst')}
          >
            <FileCode2 size={14} /> Typst (@preview/zap)
          </button>
        </div>

        <div ref={controlsRef} className="export-controls-bar">
          <label className="export-ctrl">
            <span>規格</span>
            <select
              value={standard}
              onChange={(e) => setStandard(e.target.value as SymbolStandard)}
            >
              {(Object.keys(STANDARD_LABELS) as SymbolStandard[]).map((k) => (
                <option key={k} value={k}>
                  {STANDARD_LABELS[k]}
                </option>
              ))}
            </select>
          </label>

          {tab === 'svg' && (
            <>
              <label className="export-ctrl">
                <span>アスペクト比</span>
                <select
                  value={aspectRatio}
                  onChange={(e) => {
                    setAspectRatio(e.target.value as ExportAspectRatio);
                    resetCropFrame();
                  }}
                >
                  {ASPECT_RATIO_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              {aspectRatio === 'custom' && (
                <div className="export-ctrl custom-aspect-inputs">
                  <input
                    type="number"
                    min={1}
                    max={99}
                    step={0.5}
                    value={customAspectW}
                    onChange={(e) => setCustomAspectW(Math.max(0.5, Number(e.target.value) || 1))}
                    aria-label="カスタム幅比"
                  />
                  <span>:</span>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    step={0.5}
                    value={customAspectH}
                    onChange={(e) => setCustomAspectH(Math.max(0.5, Number(e.target.value) || 1))}
                    aria-label="カスタム高さ比"
                  />
                </div>
              )}

              {aspectRatio !== 'auto' && (
                <label className="export-ctrl">
                  <span>収め方</span>
                  <select
                    value={aspectFitMode}
                    onChange={(e) => {
                      setAspectFitMode(e.target.value as ExportAspectFitMode);
                      resetCropFrame();
                    }}
                  >
                    <option value="crop">切り抜き (Crop)</option>
                    <option value="contain">余白を追加 (全体収容)</option>
                  </select>
                </label>
              )}

              {isCropDraggable && (
                <label className="export-ctrl">
                  <span className="export-ctrl-readout">拡大 {cropZoom.toFixed(2)}x</span>
                  <input
                    type="range"
                    min={0.5}
                    max={3}
                    step={0.05}
                    value={cropZoom}
                    onChange={(e) => setCropZoom(Number(e.target.value))}
                  />
                </label>
              )}

              <label className="export-ctrl check">
                <input
                  type="checkbox"
                  checked={transparentBg}
                  onChange={(e) => setTransparentBg(e.target.checked)}
                />
                <span>背景透過</span>
              </label>

              <label className="export-ctrl">
                <span>交差</span>
                <select
                  value={crossingStyle}
                  onChange={(e) => setCrossingStyle(e.target.value as CrossingStyle)}
                >
                  <option value="straight">直交</option>
                  <option value="bridge">ブリッジ</option>
                </select>
              </label>

              <label className="export-ctrl">
                <span>フォント</span>
                <select
                  value={fontFamily}
                  onChange={(e) => setFontFamily(e.target.value as 'serif' | 'sans')}
                >
                  <option value="serif">数式セリフ (論文)</option>
                  <option value="sans">サンセリフ (資料)</option>
                </select>
              </label>

              <label className="export-ctrl">
                <span className="export-ctrl-readout">線幅 {strokeWidth.toFixed(2)}px</span>
                <input
                  type="range"
                  min={1.0}
                  max={3.0}
                  step={0.25}
                  value={strokeWidth}
                  onChange={(e) => setStrokeWidth(Number(e.target.value))}
                />
              </label>

              <label className="export-ctrl">
                <span className="export-ctrl-readout">余白 {padding}px</span>
                <input
                  type="range"
                  min={8}
                  max={64}
                  step={4}
                  value={padding}
                  onChange={(e) => setPadding(Number(e.target.value))}
                />
              </label>
            </>
          )}

          {tab !== 'svg' && (
            <>
              <label className="export-ctrl check">
                <input
                  type="checkbox"
                  checked={standaloneCode}
                  onChange={(e) => setStandaloneCode(e.target.checked)}
                />
                <span>単体コンパイル用プリアンブルを含める</span>
              </label>

              <label className="export-ctrl">
                <span>スケール ({unitScaleCm}x)</span>
                <select
                  value={unitScaleCm}
                  onChange={(e) => setUnitScaleCm(Number(e.target.value))}
                >
                  <option value={0.75}>0.75x (コンパクト)</option>
                  <option value={1}>1.0x (標準)</option>
                  <option value={1.25}>1.25x (広め)</option>
                </select>
              </label>
            </>
          )}
        </div>

        <div ref={bodyRef} className="export-body">
          {tab === 'svg' ? (
            <div className="export-preview-wrapper">
              <div ref={metaRef} className="export-frame-meta">
                <span className="frame-dim-badge">
                  SVG: {exportW} × {exportH} / PNG ({pngScale}x): {exportW * pngScale} ×{' '}
                  {exportH * pngScale}px
                </span>
                {aspectRatio === 'auto' && (
                  <span className="frame-ok-badge">
                    回路に自動フィット（破線が出力境界・余白 {padding}px を含む）
                  </span>
                )}
                {aspectRatio !== 'auto' && previewBundle.framing.clipped && (
                  <span className="frame-warn-badge">
                    <Crop size={12} /> 破線の外側（暗い領域）が切り取られます —
                    ドラッグで切り抜き枠を移動可能
                  </span>
                )}
                {aspectRatio !== 'auto' && !previewBundle.framing.clipped && (
                  <span className="frame-ok-badge">
                    回路全体が出力枠内に収まっています（破線が出力境界）
                  </span>
                )}
                {isCropDraggable && (
                  <button
                    className="mini-btn export-reset-btn"
                    onClick={resetCropFrame}
                    disabled={!isCropModified}
                    title="切り抜き位置と倍率をリセット"
                  >
                    <RotateCcw size={12} /> 中央に戻す
                  </button>
                )}
              </div>
              <div
                className={`svg-preview-stage ${transparentBg ? 'checkerboard' : 'solid-white'} ${isCropDraggable ? 'is-crop-draggable' : ''}`}
                onPointerDown={handlePreviewPointerDown}
                onPointerMove={handlePreviewPointerMove}
                onPointerUp={handlePreviewPointerUp}
                onPointerCancel={handlePreviewPointerUp}
              >
                <div
                  ref={previewRef}
                  className="svg-preview-inner"
                  style={{
                    width: `${previewSize.width}px`,
                    height: `${previewSize.height}px`,
                  }}
                  dangerouslySetInnerHTML={{
                    __html: previewBundle.svg,
                  }}
                />
              </div>
            </div>
          ) : (
            <pre className="code-export-pre">{activeText}</pre>
          )}
        </div>

        <div ref={footerRef} className="modal-footer">
          <div className="footer-left">
            {tab === 'svg' && (
              <label className="export-ctrl">
                <span>PNG 解像度</span>
                <select value={pngScale} onChange={(e) => setPngScale(Number(e.target.value))}>
                  <option value={2}>2x</option>
                  <option value={3}>3x (高精細)</option>
                  <option value={4}>4x (印刷向け)</option>
                </select>
              </label>
            )}
          </div>
          <div className="footer-actions">
            <button className="pill-btn" onClick={handleCopy}>
              {copied ? <Check size={14} className="accent-green" /> : <Copy size={14} />}
              <span>{copied ? 'コピー済み' : `${copyCodeLabel}をコピー`}</span>
            </button>
            {tab === 'svg' && (
              <>
                <button className="pill-btn" onClick={handleDownloadPng}>
                  <ImageIcon size={14} /> PNG 保存
                </button>
                <button
                  className="pill-btn primary-export-btn"
                  onClick={() => downloadText(svgOutput, `${safeSheetName}.svg`, 'image/svg+xml')}
                >
                  <Download size={14} /> SVG 保存
                </button>
              </>
            )}
            {tab === 'circuitikz' && (
              <button
                className="pill-btn primary-export-btn"
                onClick={() => downloadText(tikzOutput, `${safeSheetName}.tex`, 'text/plain')}
              >
                <Download size={14} /> .tex 保存
              </button>
            )}
            {tab === 'typst' && (
              <button
                className="pill-btn primary-export-btn"
                onClick={() => downloadText(typstOutput, `${safeSheetName}.typ`, 'text/plain')}
              >
                <Download size={14} /> .typ 保存
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export const ShortcutsModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const rows: Array<[string, string]> = [
    ['左パレット クリック / D&D', '素子を配置（既存素子の上へD&Dで配線維持差し替え）'],
    [
      '端子 左クリック → 端子 / 配線上クリック',
      '自動直交配線（角ばった 90° 配線・T字接続自動ドット）',
    ],
    ['選択配線の線分 / 角をドラッグ', '端点ピンを固定したまま経路を手動微調整'],
    ['R', '選択素子を 90° 時計回り回転'],
    ['H / V', '選択素子を左右反転 / 上下反転'],
    ['G', 'グリッド直交配線 / 自由配線モード切替'],
    ['L', '選択配線のネットラベル編集'],
    ['E', 'SVG / PNG / CircuiTikZ / Typst 出力モーダルを開く'],
    ['F', '回路図全体を画面にフィット'],
    ['Ctrl+X / Ctrl+C / Ctrl+V / Ctrl+D', '切り取り / コピー / ペースト / 複製'],
    ['Ctrl+Z / Ctrl+Y', '元に戻す / やり直す'],
    ['Delete / Backspace', '選択した素子・配線を削除'],
    ['Space + ドラッグ / 中ドラッグ / 2本指', 'キャンバスをパン移動'],
    ['Esc', '配線キャンセル / 選択解除'],
  ];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card shortcuts-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>操作ガイド & ショートカット</h3>
          <button className="icon-btn compact" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="shortcuts-list">
          {rows.map(([k, desc]) => (
            <div key={k} className="shortcut-row">
              <kbd>{k}</kbd>
              <span>{desc}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
