import React, { useRef, useState } from 'react';
import {
  Activity,
  Download,
  FilePlus2,
  FolderOpen,
  Grid,
  HelpCircle,
  MessageSquarePlus,
  Moon,
  PenTool,
  Play,
  Plus,
  Redo2,
  Save,
  Sparkles,
  Spline,
  Sun,
  Undo2,
  X,
} from 'lucide-react';
import { STANDARD_LABELS } from '../core/catalog';
import { resolveOpenTabIds } from '../core/tabs';
import { CrossingStyle, ProjectDocument, SymbolStandard } from '../core/types';
import { APP_VERSION } from '../core/version';
import { CloudSyncToolbarControls, CloudSyncToolbarProps, HubBackButton } from './CloudSyncUi';

interface TopBarProps {
  project: ProjectDocument;
  canUndo: boolean;
  canRedo: boolean;
  onRenameProject: (name: string) => void;
  onRenameSheet: (sheetId: string, name: string) => void;
  onSelectSheet: (id: string) => void;
  onNewSheet: () => void;
  onCloseTab: (id: string) => void;
  onReorderTabs: (fromId: string, toId: string, position: 'before' | 'after') => void;
  onUndo: () => void;
  onRedo: () => void;
  onChangeStandard: (std: SymbolStandard) => void;
  onToggleCanvasTheme: () => void;
  onToggleRouteMode: () => void;
  onToggleCrossingStyle: (style: CrossingStyle) => void;
  onToggleGrid: () => void;
  onNewProject: () => void;
  onSaveProject: () => void;
  onLoadProjectFile: (file: File) => void;
  onOpenExport: () => void;
  onOpenShortcuts: () => void;
  onOpenFeedback: () => void;
  onLoadSamples: () => void;
  cloudSync: CloudSyncToolbarProps;
  simActive: boolean;
  onToggleSimActive: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  project,
  canUndo,
  canRedo,
  onRenameProject,
  onRenameSheet,
  onSelectSheet,
  onNewSheet,
  onCloseTab,
  onReorderTabs,
  onUndo,
  onRedo,
  onChangeStandard,
  onToggleCanvasTheme,
  onToggleRouteMode,
  onToggleCrossingStyle,
  onToggleGrid,
  onNewProject,
  onSaveProject,
  onLoadProjectFile,
  onOpenExport,
  onOpenShortcuts,
  onOpenFeedback,
  onLoadSamples,
  cloudSync,
  simActive,
  onToggleSimActive,
}) => {
  const openFileRef = useRef<HTMLInputElement>(null);
  const [dragTabId, setDragTabId] = useState<string | null>(null);
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [editingTabName, setEditingTabName] = useState('');
  const [dropHint, setDropHint] = useState<{
    targetId: string;
    position: 'before' | 'after';
  } | null>(null);

  const { settings } = project;
  const openIds = resolveOpenTabIds(project);
  const sheets = openIds.map((id) => project.sheets[id]).filter(Boolean);

  const commitRename = (sheetId: string) => {
    const trimmed = editingTabName.trim();
    setEditingTabId(null);
    if (trimmed) onRenameSheet(sheetId, trimmed);
  };

  return (
    <header className="topbar">
      <div className="topbar-row main-toolbar">
        {/* Brand + Project Name */}
        <div className="toolbar-group brand-group">
          <HubBackButton />
          <div className="brand-logo" title={`SchaltFlow Analog ${APP_VERSION.full}`}>
            <Activity size={18} className="accent-amber" />
            <span className="brand-logo-text">
              SchaltFlow <span className="accent-amber">Analog</span>
            </span>
            <span className="brand-version">{APP_VERSION.short}</span>
          </div>
          <input
            className="project-name-input"
            value={project.name}
            onChange={(e) => onRenameProject(e.target.value)}
            title="プロジェクト名"
          />
        </div>

        {/* Standard Selector + Paper/Dark + Crossing + Route Mode + Draw/Sim Switch */}
        <div className="toolbar-group">
          <div className="mode-segment" role="group" aria-label="作図 / シミュレーションモード切替">
            <button
              type="button"
              className={`mode-seg-btn ${!simActive ? 'active' : ''}`}
              onClick={() => {
                if (simActive) onToggleSimActive();
              }}
              data-tooltip="作図モード（出版品質の回路図編集）"
            >
              <PenTool size={13} />
              <span>作図</span>
            </button>
            <button
              type="button"
              className={`mode-seg-btn sim ${simActive ? 'active' : ''}`}
              onClick={() => {
                if (!simActive) onToggleSimActive();
              }}
              data-tooltip="シミュレーションモード（DC動作点 / 過渡波形 / ACボード線図）"
            >
              <Play size={13} />
              <span>解析</span>
            </button>
          </div>

          <div className="divider" />

          <label
            className="select-pill"
            data-tooltip="回路記号の標準規格 (IEC/JIS・IEEE/ANSI・旧JIS)"
          >
            <span>規格</span>
            <select
              value={settings.standard}
              onChange={(e) => onChangeStandard(e.target.value as SymbolStandard)}
              aria-label="回路記号の標準規格"
            >
              {(Object.keys(STANDARD_LABELS) as SymbolStandard[]).map((k) => (
                <option key={k} value={k}>
                  {STANDARD_LABELS[k]}
                </option>
              ))}
            </select>
          </label>

          <button
            className={`icon-btn ${settings.canvasTheme === 'paper' ? 'active-amber' : ''}`}
            onClick={onToggleCanvasTheme}
            data-tooltip={
              settings.canvasTheme === 'paper'
                ? '背景: 紙面 (白)（クリックでダークへ切替）'
                : '背景: ダーク（クリックで紙面 (白) へ切替）'
            }
            aria-label="キャンバス背景を紙面(白) / ダークで切替"
          >
            {settings.canvasTheme === 'paper' ? <Sun size={15} /> : <Moon size={15} />}
          </button>

          <button
            className={`icon-btn ${settings.routeMode === 'grid' ? 'active-blue' : 'active-purple'}`}
            onClick={onToggleRouteMode}
            data-tooltip={
              settings.routeMode === 'grid'
                ? '配線: 直交グリッド自動配線（G で自由配線へ切替）'
                : '配線: 自由配線（G で直交グリッドへ切替）'
            }
            aria-label={settings.routeMode === 'grid' ? '直交グリッド配線' : '自由配線'}
          >
            {settings.routeMode === 'grid' ? <Grid size={15} /> : <Spline size={15} />}
          </button>

          <label className="select-pill" data-tooltip="非接続の直交配線交差の表現">
            <span>交差</span>
            <select
              value={settings.crossingStyle}
              onChange={(e) => onToggleCrossingStyle(e.target.value as CrossingStyle)}
              aria-label="非接続の直交配線交差の表現"
            >
              <option value="straight">直交 (標準)</option>
              <option value="bridge">ブリッジ (弧)</option>
            </select>
          </label>

          <button
            className={`icon-btn ${settings.showGrid ? 'active-blue' : ''}`}
            onClick={onToggleGrid}
            data-tooltip={
              settings.showGrid
                ? 'グリッド点: 表示中（クリックで非表示）'
                : 'グリッド点: 非表示（クリックで表示）'
            }
            aria-label="グリッド点の表示切替"
          >
            <Grid size={15} />
          </button>
        </div>

        {/* Right History, File, Export, Cloud & Utility Actions (matches Logic order) */}
        <div className="toolbar-group right-group">
          <button
            className="icon-btn"
            onClick={onUndo}
            disabled={!canUndo}
            data-tooltip="元に戻す (Ctrl+Z)"
            aria-label="元に戻す"
          >
            <Undo2 size={15} />
          </button>
          <button
            className="icon-btn"
            onClick={onRedo}
            disabled={!canRedo}
            data-tooltip="やり直す (Ctrl+Y)"
            aria-label="やり直す"
          >
            <Redo2 size={15} />
          </button>

          <div className="divider" />

          <button
            className="icon-btn"
            onClick={onNewProject}
            data-tooltip="新規プロジェクトを作成"
            aria-label="新規プロジェクトを作成"
          >
            <FilePlus2 size={15} />
          </button>
          <button
            className="icon-btn"
            onClick={() => openFileRef.current?.click()}
            data-tooltip="プロジェクトを開く (.sfanalog.json / .lacirc.json)"
            aria-label="プロジェクトを開く"
          >
            <FolderOpen size={15} />
          </button>
          <button
            className="icon-btn"
            onClick={onSaveProject}
            data-tooltip="プロジェクトをJSON保存 (.sfanalog.json)"
            aria-label="プロジェクト保存"
          >
            <Save size={15} />
          </button>
          <input
            ref={openFileRef}
            type="file"
            accept=".json,.sfanalog.json,.lacirc.json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onLoadProjectFile(f);
              e.target.value = '';
            }}
          />

          <div className="divider" />

          <button
            className="icon-btn primary-export-btn"
            onClick={onOpenExport}
            data-tooltip="SVG / PNG / LaTeX (CircuiTikZ) / Typst 出力 (E)"
            aria-label="SVG / TeX / Typst 出力"
          >
            <Download size={15} />
          </button>

          <div className="divider" />

          <CloudSyncToolbarControls {...cloudSync} />

          <div className="divider" />

          <button
            className="icon-btn"
            onClick={onLoadSamples}
            data-tooltip="サンプル回路集を読み込む"
            data-tooltip-align="right"
            aria-label="サンプル回路集を読み込む"
          >
            <Sparkles size={15} />
          </button>
          <button
            className="icon-btn"
            onClick={onOpenFeedback}
            data-tooltip="フィードバック・不具合報告 (GitHub Issue)"
            data-tooltip-align="right"
            aria-label="フィードバック・不具合報告 (GitHub Issue)"
          >
            <MessageSquarePlus size={15} />
          </button>
          <button
            className="icon-btn"
            onClick={onOpenShortcuts}
            data-tooltip="操作ガイド・ショートカット (?)"
            data-tooltip-align="right"
            aria-label="操作ガイド・ショートカット"
          >
            <HelpCircle size={15} />
          </button>
        </div>
      </div>

      {/* Sheet Tabs Bar */}
      <div className="topbar-row tabs-bar">
        <div className="tabs-list">
          {sheets.map((sheet) => {
            const isActive = project.activeSheetId === sheet.id;
            const isEditing = editingTabId === sheet.id;
            const isDragging = dragTabId === sheet.id;
            const hintClass =
              dropHint?.targetId === sheet.id
                ? dropHint.position === 'before'
                  ? 'drop-before'
                  : 'drop-after'
                : '';
            return (
              <div
                key={sheet.id}
                className={`circuit-tab ${isActive ? 'active' : ''} ${isDragging ? 'dragging-tab' : ''} ${hintClass}`}
                draggable={!isEditing}
                onClick={() => onSelectSheet(sheet.id)}
                onDoubleClick={() => {
                  setEditingTabId(sheet.id);
                  setEditingTabName(sheet.name);
                }}
                onDragStart={(e) => {
                  setDragTabId(sheet.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={(e) => {
                  if (!dragTabId || dragTabId === sheet.id) return;
                  e.preventDefault();
                  const rect = e.currentTarget.getBoundingClientRect();
                  const pos = e.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
                  setDropHint({ targetId: sheet.id, position: pos });
                }}
                onDragLeave={() => setDropHint((p) => (p?.targetId === sheet.id ? null : p))}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragTabId && dropHint && dragTabId !== sheet.id) {
                    onReorderTabs(dragTabId, sheet.id, dropHint.position);
                  }
                  setDragTabId(null);
                  setDropHint(null);
                }}
                onDragEnd={() => {
                  setDragTabId(null);
                  setDropHint(null);
                }}
                title="ダブルクリックでシート名を変更"
              >
                {isEditing ? (
                  <input
                    className="tab-rename-input"
                    value={editingTabName}
                    autoFocus
                    onChange={(e) => setEditingTabName(e.target.value)}
                    onBlur={() => commitRename(sheet.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitRename(sheet.id);
                      else if (e.key === 'Escape') setEditingTabId(null);
                    }}
                    onClick={(e) => e.stopPropagation()}
                  />
                ) : (
                  <span>{sheet.name}</span>
                )}
                <button
                  className="tab-close-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseTab(sheet.id);
                  }}
                  title="タブを閉じる"
                >
                  <X size={12} />
                </button>
              </div>
            );
          })}
          <button
            className="mini-btn add-tab-btn"
            onClick={onNewSheet}
            title="新しい回路シートを追加"
          >
            <Plus size={13} />
            <span>新規シート</span>
          </button>
        </div>
      </div>
    </header>
  );
};
