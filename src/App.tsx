import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, Layers, PanelLeft, PanelRight, Plus } from 'lucide-react';
import { hitTestComponent, screenToWorld, Viewport } from './canvas/hitTest';
import { renderComponentDragPreview } from './canvas/renderer';
import { CloudConflictModal } from './components/CloudSyncUi';
import { ComponentPalette, DragComponentPayload } from './components/ComponentPalette';
import { ContextMenu, ContextMenuState } from './components/ContextMenu';
import { InspectorPanel } from './components/InspectorPanel';
import { ExportModal, ShortcutsModal } from './components/Modals';
import { NewProjectModal } from './components/NewProjectModal';
import { SchematicCanvas } from './components/SchematicCanvas';
import { SimulationDock } from './components/SimulationDock';
import { TopBar } from './components/TopBar';
import { COMPONENT_CATALOG, GRID_SIZE, snapToGrid } from './core/catalog';
import { buildFeedbackIssueUrl } from './core/feedback';
import {
  createBlankAnalogProject,
  NewProjectChoice,
  shouldConfirmBeforeLoadSample,
  shouldConfirmBeforeNewProject,
  shouldConfirmBeforeOpenCloudProject,
} from './core/projectLifecycle';
import { resolveOpenTabIds } from './core/tabs';
import {
  CanvasTheme,
  ComponentInstance,
  ComponentType,
  ProjectDocument,
  SymbolStandard,
  Wire,
} from './core/types';
import { APP_VERSION } from './core/version';
import { useAnalogSimulation } from './store/useAnalogSimulation';
import { useCloudSync } from './store/useCloudSync';
import { useSchematicStore } from './store/useSchematicStore';

const LEFT_SIDEBAR_MIN_W = 248;
const RIGHT_SIDEBAR_MIN_W = 272;
const SIDEBAR_MAX_W = 560;
const LEFT_W_KEY = 'schaltflow-analog:leftSidebarW';
const RIGHT_W_KEY = 'schaltflow-analog:rightSidebarW';
const TOUCH_UI_QUERY = '(max-width: 900px), (pointer: coarse), (max-height: 520px)';

function getSidebarMaxWidth(minW: number): number {
  if (typeof window === 'undefined') return SIDEBAR_MAX_W;
  return Math.max(minW, Math.min(SIDEBAR_MAX_W, Math.round(window.innerWidth * 0.42)));
}

function loadSidebarWidth(key: string, minW: number): number {
  if (typeof window === 'undefined') return minW;
  try {
    const n = Number(localStorage.getItem(key));
    if (Number.isFinite(n) && n >= minW) {
      return Math.min(getSidebarMaxWidth(minW), Math.round(n));
    }
  } catch {
    // ignore storage errors
  }
  return minW;
}

const DragOverlay: React.FC<{
  payload: DragComponentPayload;
  clientX: number;
  clientY: number;
  standard: SymbolStandard;
  theme: CanvasTheme;
  zoom: number;
}> = ({ payload, clientX, clientY, standard, theme, zoom }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ cssWidth: 100, cssHeight: 72 });

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const entry = COMPONENT_CATALOG[payload.type];
    const dummy: ComponentInstance = {
      id: '__drag__',
      type: payload.type,
      x: 0,
      y: 0,
      rotation: 0,
      refDes: entry.refPrefix,
      value: entry.defaultValue,
      props: { ...entry.defaultProps },
    };
    setSize(renderComponentDragPreview(canvas, dummy, standard, theme, zoom));
  }, [payload, standard, theme, zoom]);

  return (
    <canvas
      ref={ref}
      style={{
        position: 'fixed',
        left: clientX - size.cssWidth / 2,
        top: clientY - size.cssHeight / 2,
        width: size.cssWidth,
        height: size.cssHeight,
        pointerEvents: 'none',
        zIndex: 999,
        filter: 'drop-shadow(0 8px 20px rgba(0,0,0,0.55))',
      }}
    />
  );
};

export const App: React.FC = () => {
  const store = useSchematicStore();
  const { project, activeSheet, selectedComponentIds, selectedWireIds } = store;

  const viewportRef = useRef<Viewport>({ x: 60, y: 40, zoom: 1.15 });
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const [fitTrigger, setFitTrigger] = useState(0);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [showExportModal, setShowExportModal] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [showConflictModal, setShowConflictModal] = useState(false);
  const [pendingReplaceAction, setPendingReplaceAction] = useState<
    | null
    | { kind: 'new_project' }
    | { kind: 'load_sample' }
    | { kind: 'open_cloud'; projectId: string; projectName?: string }
  >(null);
  const pristineBlankFpRef = useRef<string | null>(null);

  const sim = useAnalogSimulation(activeSheet);
  const [simDockHeight, setSimDockHeight] = useState(() =>
    typeof window !== 'undefined'
      ? Math.max(240, Math.min(540, Math.round(window.innerHeight * 0.4)))
      : 320,
  );
  const simDockResizeRef = useRef<{ startY: number; startH: number } | null>(null);

  const startSimDockResize = (e: React.MouseEvent) => {
    e.preventDefault();
    simDockResizeRef.current = { startY: e.clientY, startH: simDockHeight };
    const onMove = (ev: MouseEvent) => {
      const drag = simDockResizeRef.current;
      if (!drag) return;
      const maxH = Math.max(260, Math.round(window.innerHeight * 0.65));
      const nextH = Math.max(168, Math.min(maxH, drag.startH + (drag.startY - ev.clientY)));
      setSimDockHeight(nextH);
    };
    const onUp = () => {
      simDockResizeRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const cloudSync = useCloudSync<ProjectDocument>({
    appType: 'analog',
    project,
    projectName: project.name,
    onApplyRemoteProject: (remoteDoc) => {
      try {
        store.replaceProjectDocument(remoteDoc);
      } catch (err) {
        store.showToast(
          err instanceof Error ? err.message : 'クラウドデータの読み込みに失敗しました',
        );
      }
    },
    onNotify: store.showToast,
  });

  const conflictRef = useRef<string | null>(null);
  useEffect(() => {
    const c = cloudSync.syncState.conflict;
    const key = c ? `${c.projectId}:${c.serverProject.revision}` : null;
    if (key && key !== conflictRef.current) {
      conflictRef.current = key;
      setShowConflictModal(true);
    } else if (!key) {
      conflictRef.current = null;
      setShowConflictModal(false);
    }
  }, [cloudSync.syncState.conflict]);

  const [draggingComp, setDraggingComp] = useState<DragComponentPayload | null>(null);
  const [dragCursor, setDragCursor] = useState<{ x: number; y: number } | null>(null);
  const [dragOverCanvas, setDragOverCanvas] = useState(false);
  const quickPlaceCountRef = useRef(0);

  // 3-axis responsive detection: phones (portrait/landscape), tablets (pointer: coarse), or narrow/short viewports
  const [isTouchUi, setIsTouchUi] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(TOUCH_UI_QUERY).matches : false,
  );
  const [leftSidebarOpen, setLeftSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? !window.matchMedia(TOUCH_UI_QUERY).matches : true,
  );
  const [rightSidebarOpen, setRightSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? !window.matchMedia(TOUCH_UI_QUERY).matches : true,
  );
  const [leftSidebarWidth, setLeftSidebarWidth] = useState(() =>
    loadSidebarWidth(LEFT_W_KEY, LEFT_SIDEBAR_MIN_W),
  );
  const [rightSidebarWidth, setRightSidebarWidth] = useState(() =>
    loadSidebarWidth(RIGHT_W_KEY, RIGHT_SIDEBAR_MIN_W),
  );
  const [resizingSidebar, setResizingSidebar] = useState<'left' | 'right' | null>(null);
  const sidebarResizeRef = useRef<{
    side: 'left' | 'right';
    startX: number;
    startWidth: number;
  } | null>(null);

  // Persist desktop sidebar widths when not actively dragging
  useEffect(() => {
    if (resizingSidebar) return;
    try {
      localStorage.setItem(LEFT_W_KEY, String(leftSidebarWidth));
      localStorage.setItem(RIGHT_W_KEY, String(rightSidebarWidth));
    } catch {
      // ignore storage errors
    }
  }, [leftSidebarWidth, rightSidebarWidth, resizingSidebar]);

  // Clamp desktop sidebar widths if browser window shrinks
  useEffect(() => {
    const onResize = () => {
      const leftMax = getSidebarMaxWidth(LEFT_SIDEBAR_MIN_W);
      const rightMax = getSidebarMaxWidth(RIGHT_SIDEBAR_MIN_W);
      setLeftSidebarWidth((w) => Math.max(LEFT_SIDEBAR_MIN_W, Math.min(leftMax, w)));
      setRightSidebarWidth((w) => Math.max(RIGHT_SIDEBAR_MIN_W, Math.min(rightMax, w)));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Dynamically switch between desktop docked sidebars and touch overlay drawers
  useEffect(() => {
    const touchMq = window.matchMedia(TOUCH_UI_QUERY);
    const onTouchChange = (e: MediaQueryListEvent) => {
      setIsTouchUi(e.matches);
      if (e.matches) {
        setLeftSidebarOpen(false);
        setRightSidebarOpen(false);
      } else {
        setLeftSidebarOpen(true);
        setRightSidebarOpen(true);
      }
    };
    touchMq.addEventListener('change', onTouchChange);
    return () => touchMq.removeEventListener('change', onTouchChange);
  }, []);

  const toggleLeftSidebar = useCallback(() => {
    setLeftSidebarOpen((open) => {
      const next = !open;
      if (next && isTouchUi) setRightSidebarOpen(false);
      return next;
    });
  }, [isTouchUi]);

  const toggleRightSidebar = useCallback(() => {
    setRightSidebarOpen((open) => {
      const next = !open;
      if (next && isTouchUi) setLeftSidebarOpen(false);
      return next;
    });
  }, [isTouchUi]);

  const startSidebarResize = useCallback(
    (side: 'left' | 'right', e: React.MouseEvent) => {
      if (isTouchUi) return;
      e.preventDefault();
      sidebarResizeRef.current = {
        side,
        startX: e.clientX,
        startWidth: side === 'left' ? leftSidebarWidth : rightSidebarWidth,
      };
      setResizingSidebar(side);
    },
    [isTouchUi, leftSidebarWidth, rightSidebarWidth],
  );

  const resetSidebarWidth = useCallback((side: 'left' | 'right') => {
    if (side === 'left') setLeftSidebarWidth(LEFT_SIDEBAR_MIN_W);
    else setRightSidebarWidth(RIGHT_SIDEBAR_MIN_W);
  }, []);

  useEffect(() => {
    if (!resizingSidebar) return;
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (e: MouseEvent) => {
      const drag = sidebarResizeRef.current;
      if (!drag) return;
      const minW = drag.side === 'left' ? LEFT_SIDEBAR_MIN_W : RIGHT_SIDEBAR_MIN_W;
      const maxW = getSidebarMaxWidth(minW);
      const delta = drag.side === 'left' ? e.clientX - drag.startX : drag.startX - e.clientX;
      const next = Math.max(minW, Math.min(maxW, Math.round(drag.startWidth + delta)));
      if (drag.side === 'left') setLeftSidebarWidth(next);
      else setRightSidebarWidth(next);
    };

    const onUp = () => {
      sidebarResizeRef.current = null;
      setResizingSidebar(null);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp);
    return () => {
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onUp);
    };
  }, [resizingSidebar]);

  const handleEndDrag = useCallback(() => {
    setDraggingComp(null);
    setDragCursor(null);
    setDragOverCanvas(false);
  }, []);

  const handleTouchDropComponent = useCallback(
    (payload: DragComponentPayload, clientX: number, clientY: number) => {
      if (!activeSheet) return;
      const host = canvasHostRef.current;
      if (!host) return;
      const rect = host.getBoundingClientRect();
      if (
        clientX < rect.left ||
        clientX > rect.right ||
        clientY < rect.top ||
        clientY > rect.bottom
      ) {
        return;
      }
      const worldPt = screenToWorld(
        { x: clientX - rect.left, y: clientY - rect.top },
        viewportRef.current,
      );
      const hit = hitTestComponent(worldPt, activeSheet);
      if (hit && hit.type !== payload.type) {
        store.replaceComponent(hit.id, payload.type);
      } else {
        store.addComponentAt(payload.type, worldPt.x, worldPt.y);
      }
    },
    [activeSheet, store],
  );

  const handleQuickAdd = useCallback(
    (type: ComponentType) => {
      if (!activeSheet) return;
      const vp = viewportRef.current;
      const host = canvasHostRef.current;
      const cx = host ? host.clientWidth / 2 : 360;
      const cy = host ? host.clientHeight / 2 : 240;
      const step = (quickPlaceCountRef.current++ % 6) * GRID_SIZE;
      const worldX = (cx - vp.x) / vp.zoom + step;
      const worldY = (cy - vp.y) / vp.zoom + step;
      store.addComponentAt(type, snapToGrid(worldX), snapToGrid(worldY));
    },
    [activeSheet, store],
  );

  const handleQuickEditWireLabel = useCallback(
    (wire: Wire) => {
      const current = wire.netLabel ?? '';
      const next = window.prompt('配線のネットラベルを入力（空で削除）:', current);
      if (next !== null) {
        store.updateWire(wire.id, { netLabel: next.trim() || undefined });
      }
    },
    [store],
  );

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (mod && key === 'z' && !e.shiftKey) {
        e.preventDefault();
        store.undo();
      } else if ((mod && key === 'y') || (mod && e.shiftKey && key === 'z')) {
        e.preventDefault();
        store.redo();
      } else if (mod && key === 'c') {
        e.preventDefault();
        store.copySelection();
      } else if (mod && key === 'x') {
        e.preventDefault();
        store.cutSelection();
      } else if (mod && key === 'v') {
        e.preventDefault();
        store.pasteSelection();
      } else if (mod && key === 'd') {
        e.preventDefault();
        store.duplicateSelection();
      } else if (mod && key === 'a') {
        e.preventDefault();
        store.selectAll();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        store.deleteSelection();
      } else if (!mod && key === 'r') {
        e.preventDefault();
        store.rotateSelected();
      } else if (!mod && key === 'h') {
        e.preventDefault();
        store.flipSelected('x');
      } else if (!mod && key === 'v') {
        e.preventDefault();
        store.flipSelected('y');
      } else if (!mod && key === 'g') {
        e.preventDefault();
        store.updateSettings({
          routeMode: project.settings.routeMode === 'grid' ? 'free' : 'grid',
        });
      } else if (!mod && key === 'f') {
        e.preventDefault();
        setFitTrigger((n) => n + 1);
      } else if (!mod && key === 'e') {
        e.preventDefault();
        if (activeSheet) setShowExportModal(true);
      } else if (!mod && key === 'l' && activeSheet && selectedWireIds.size === 1) {
        e.preventDefault();
        const wid = Array.from(selectedWireIds)[0];
        const w = activeSheet.wires.find((x) => x.id === wid);
        if (w) handleQuickEditWireLabel(w);
      } else if (e.key === '?') {
        e.preventDefault();
        setShowShortcutsModal((v) => !v);
      } else if (e.key === 'Escape') {
        setShowExportModal(false);
        setShowShortcutsModal(false);
        setContextMenu(null);
        store.setSelectedComponentIds(new Set());
        store.setSelectedWireIds(new Set());
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeSheet, handleQuickEditWireLabel, project.settings.routeMode, selectedWireIds, store]);

  return (
    <div className={`app-shell ${isTouchUi ? 'touch-ui' : ''}`}>
      <TopBar
        project={project}
        canUndo={store.canUndo}
        canRedo={store.canRedo}
        onRenameProject={store.renameProject}
        onRenameSheet={store.renameSheet}
        onSelectSheet={store.selectSheet}
        onNewSheet={store.addSheet}
        onCloseTab={store.closeSheetTab}
        onReorderTabs={store.reorderTabs}
        onUndo={store.undo}
        onRedo={store.redo}
        onChangeStandard={(standard) => store.updateSettings({ standard })}
        onToggleCanvasTheme={() =>
          store.updateSettings({
            canvasTheme: project.settings.canvasTheme === 'paper' ? 'dark' : 'paper',
          })
        }
        onToggleRouteMode={() =>
          store.updateSettings({
            routeMode: project.settings.routeMode === 'grid' ? 'free' : 'grid',
          })
        }
        onToggleCrossingStyle={(crossingStyle) => store.updateSettings({ crossingStyle })}
        onToggleGrid={() => store.updateSettings({ showGrid: !project.settings.showGrid })}
        onNewProject={() => {
          const isPristineBlank =
            pristineBlankFpRef.current !== null &&
            JSON.stringify(project) === pristineBlankFpRef.current;
          if (
            !shouldConfirmBeforeNewProject({
              syncStatus: cloudSync.syncState.status,
              linkedProjectId: cloudSync.syncState.projectId,
              isPristineBlank,
            })
          ) {
            const blank = createBlankAnalogProject(project.settings);
            pristineBlankFpRef.current = JSON.stringify(blank);
            cloudSync.detachToLocal();
            store.replaceProjectDocument(blank);
            store.showToast('新規プロジェクトを作成しました');
            return;
          }
          setPendingReplaceAction({ kind: 'new_project' });
        }}
        onSaveProject={store.saveProjectToFile}
        onLoadProjectFile={(file) => {
          cloudSync.detachToLocal();
          store.loadProjectFromFile(file);
        }}
        onOpenExport={() => {
          if (activeSheet) setShowExportModal(true);
        }}
        onOpenShortcuts={() => setShowShortcutsModal(true)}
        onOpenFeedback={() => {
          const isStandalone =
            window.matchMedia('(display-mode: standalone)').matches ||
            Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
          const url = buildFeedbackIssueUrl(APP_VERSION.full, {
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
            devicePixelRatio: window.devicePixelRatio,
            isTouchUi,
            coarsePointer: window.matchMedia('(pointer: coarse)').matches,
            maxTouchPoints: navigator.maxTouchPoints ?? 0,
            isStandalone,
            inputMode: project.settings.inputMode,
            userAgent: navigator.userAgent,
            settingsSummary: `standard=${project.settings.standard}, theme=${project.settings.canvasTheme}, route=${project.settings.routeMode}`,
          });
          window.open(url, '_blank', 'noopener,noreferrer');
        }}
        onLoadSamples={() => {
          const openTabCount = resolveOpenTabIds(project).length;
          if (!shouldConfirmBeforeLoadSample(openTabCount)) {
            pristineBlankFpRef.current = null;
            cloudSync.detachToLocal();
            store.loadSamples();
            return;
          }
          setPendingReplaceAction({ kind: 'load_sample' });
        }}
        cloudSync={{
          authChecked: cloudSync.authChecked,
          user: cloudSync.user,
          quota: cloudSync.quota,
          syncState: cloudSync.syncState,
          cloudProjects: cloudSync.cloudProjects,
          loadingCloudList: cloudSync.loadingCloudList,
          busyAction: cloudSync.busyAction,
          onRefreshCloudProjects: () => void cloudSync.refreshCloudProjects(),
          onSaveToCloudNow: () => void cloudSync.saveToCloudNow(),
          onSaveAsNewCloudProject: () => void cloudSync.saveAsNewCloudProject(),
          onOpenCloudProject: (id) => {
            const isPristineBlank =
              pristineBlankFpRef.current !== null &&
              JSON.stringify(project) === pristineBlankFpRef.current;
            const needConfirm = shouldConfirmBeforeOpenCloudProject({
              targetProjectId: id,
              syncStatus: cloudSync.syncState.status,
              linkedProjectId: cloudSync.syncState.projectId,
              isPristineBlank,
            });
            if (!needConfirm) {
              void cloudSync.openCloudProject(id);
              return;
            }
            const targetName = cloudSync.cloudProjects.find((p) => p.id === id)?.name;
            setPendingReplaceAction({ kind: 'open_cloud', projectId: id, projectName: targetName });
          },
          onOpenConflictModal: () => setShowConflictModal(true),
          onSignOut: () => void cloudSync.signOut(),
        }}
        simActive={sim.simActive}
        onToggleSimActive={sim.toggleSimActive}
      />

      <main className="workspace-main">
        {isTouchUi && (leftSidebarOpen || rightSidebarOpen) && (
          <div
            className="mobile-drawer-backdrop"
            onClick={() => {
              setLeftSidebarOpen(false);
              setRightSidebarOpen(false);
            }}
          />
        )}

        {/* Left Palette Slot */}
        <div
          className={`sidebar-slot sidebar-left ${leftSidebarOpen ? 'open' : 'closed'} ${
            resizingSidebar === 'left' ? 'is-resizing' : ''
          }`}
          style={{ '--left-sidebar-w': `${leftSidebarWidth}px` } as React.CSSProperties}
        >
          <ComponentPalette
            standard={project.settings.standard}
            isMobile={isTouchUi}
            hasActiveCanvas={Boolean(activeSheet)}
            onCloseSidebar={() => setLeftSidebarOpen(false)}
            onQuickAdd={handleQuickAdd}
            onDragStartComponent={(payload, x, y) => {
              setDraggingComp(payload);
              setDragCursor({ x, y });
              setDragOverCanvas(false);
              // On touch/tablet UI, dragging a component out auto-closes the drawer!
              if (isTouchUi) setLeftSidebarOpen(false);
            }}
            onDragMoveComponent={(x, y) => setDragCursor({ x, y })}
            onTouchDropComponent={handleTouchDropComponent}
            onDragEndComponent={handleEndDrag}
          />
        </div>

        {/* Desktop Left Resize Handle */}
        {!isTouchUi && leftSidebarOpen && (
          <div
            className={`sidebar-resize-handle sidebar-resize-left ${
              resizingSidebar === 'left' ? 'active' : ''
            }`}
            onMouseDown={(e) => startSidebarResize('left', e)}
            onDoubleClick={() => resetSidebarWidth('left')}
            title="ドラッグでパーツパレット幅を変更（ダブルクリックで最小幅に戻す）"
            role="separator"
            aria-orientation="vertical"
            aria-label="パーツパレットの幅を変更"
          />
        )}

        {/* Center Canvas Stage */}
        <div ref={canvasHostRef} className="workspace-canvas-col">
          <button
            className={`icon-btn canvas-floating-toggle canvas-floating-left ${
              leftSidebarOpen ? 'is-hidden' : 'is-visible'
            }`}
            onClick={toggleLeftSidebar}
            title="左パーツパレットを表示"
            aria-label="回路素子を開く"
            tabIndex={leftSidebarOpen ? -1 : 0}
          >
            <PanelLeft size={15} />
            <span>回路素子を開く</span>
          </button>

          <button
            className={`icon-btn canvas-floating-toggle canvas-floating-right ${
              rightSidebarOpen ? 'is-hidden' : 'is-visible'
            }`}
            onClick={toggleRightSidebar}
            title="右インスペクタを表示"
            aria-label="インスペクタを開く"
            tabIndex={rightSidebarOpen ? -1 : 0}
          >
            <span>インスペクタを開く</span>
            <PanelRight size={15} />
          </button>

          {activeSheet ? (
            <div className="canvas-and-dock">
              <div className="canvas-stage-slot">
                <SchematicCanvas
                  project={project}
                  sheet={activeSheet}
                  selectedComponentIds={selectedComponentIds}
                  selectedWireIds={selectedWireIds}
                  onSelect={(c, w) => {
                    store.setSelectedComponentIds(c);
                    store.setSelectedWireIds(w);
                  }}
                  onAddComponentAt={store.addComponentAt}
                  onReplaceComponent={store.replaceComponent}
                  onMoveComponents={store.moveComponents}
                  onResizeFrame={store.resizeFrame}
                  onAddWire={store.addWire}
                  onExtendFloatingWire={store.extendFloatingWire}
                  onUpdateWirePoints={store.updateWirePoints}
                  onQuickEditWireLabel={handleQuickEditWireLabel}
                  onOpenContextMenu={setContextMenu}
                  onChangeInputMode={(inputMode) => store.updateSettings({ inputMode })}
                  draggingComponent={draggingComp}
                  dragCursor={dragCursor}
                  onDragOverCanvasChange={setDragOverCanvas}
                  onDropComplete={handleEndDrag}
                  viewportRef={viewportRef}
                  fitTrigger={fitTrigger}
                  simOverlay={sim.overlayData}
                  onToggleProbeNode={sim.toggleNodeProbe}
                />
              </div>
              {sim.simActive && (
                <SimulationDock
                  sim={sim}
                  height={simDockHeight}
                  onStartResize={startSimDockResize}
                />
              )}
            </div>
          ) : (
            <div className="empty-stage">
              <Activity size={40} className="accent-amber" />
              <h2>開いている回路図シートがありません</h2>
              <p>新規シートを作成するか、既存のシートを開いて編集を再開してください。</p>
              <div className="empty-actions">
                <button className="pill-btn primary-export-btn" onClick={store.addSheet}>
                  <Plus size={15} /> 新規シートを作成
                </button>
                {Object.values(project.sheets).map((s) => (
                  <button key={s.id} className="pill-btn" onClick={() => store.selectSheet(s.id)}>
                    <Layers size={14} /> {s.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Desktop Right Resize Handle */}
        {!isTouchUi && rightSidebarOpen && (
          <div
            className={`sidebar-resize-handle sidebar-resize-right ${
              resizingSidebar === 'right' ? 'active' : ''
            }`}
            onMouseDown={(e) => startSidebarResize('right', e)}
            onDoubleClick={() => resetSidebarWidth('right')}
            title="ドラッグでインスペクタ幅を変更（ダブルクリックで最小幅に戻す）"
            role="separator"
            aria-orientation="vertical"
            aria-label="インスペクタの幅を変更"
          />
        )}

        {/* Right Inspector Slot */}
        <div
          className={`sidebar-slot sidebar-right ${rightSidebarOpen ? 'open' : 'closed'} ${
            resizingSidebar === 'right' ? 'is-resizing' : ''
          }`}
          style={{ '--right-sidebar-w': `${rightSidebarWidth}px` } as React.CSSProperties}
        >
          <InspectorPanel
            project={project}
            sheet={activeSheet}
            selectedComponentIds={selectedComponentIds}
            selectedWireIds={selectedWireIds}
            onCloseSidebar={() => setRightSidebarOpen(false)}
            onUpdateComponent={store.updateComponent}
            onReplaceComponent={store.replaceComponent}
            onRotateSelected={() => store.rotateSelected()}
            onFlipSelected={(axis) => store.flipSelected(axis)}
            onUpdateWire={store.updateWire}
            onRerouteWire={store.rerouteWire}
            onDeleteSelection={(keepWires) =>
              store.deleteSelection(undefined, undefined, keepWires)
            }
            onRenameSheet={store.renameSheet}
            onToggleShowPinDots={() =>
              store.updateSettings({ showPinDots: !project.settings.showPinDots })
            }
            simActive={sim.simActive}
          />
        </div>
      </main>

      {/* Drag symbol ghost overlay (shown while dragging outside canvas before canvas ghost takes over) */}
      {draggingComp && dragCursor && !dragOverCanvas && (
        <DragOverlay
          payload={draggingComp}
          clientX={dragCursor.x}
          clientY={dragCursor.y}
          standard={project.settings.standard}
          theme={project.settings.canvasTheme}
          zoom={viewportRef.current.zoom}
        />
      )}

      {/* Context Menu */}
      {contextMenu && (
        <ContextMenu
          menu={contextMenu}
          onClose={() => setContextMenu(null)}
          onRotate={() => store.rotateSelected()}
          onFlipX={() => store.flipSelected('x')}
          onFlipY={() => store.flipSelected('y')}
          onDuplicate={store.duplicateSelection}
          onCopy={store.copySelection}
          onCut={store.cutSelection}
          onPaste={() => store.pasteSelection()}
          onDelete={(keepWires) => store.deleteSelection(undefined, undefined, keepWires)}
          onReplaceComponent={store.replaceComponent}
          onEditWireLabel={handleQuickEditWireLabel}
          onSetWireLineStyle={(wireId, lineStyle) => store.updateWire(wireId, { lineStyle })}
          onRerouteWire={store.rerouteWire}
          onAlignToGrid={store.alignToGrid}
          onFitView={() => setFitTrigger((n) => n + 1)}
        />
      )}

      {/* Modals */}
      {showExportModal && activeSheet && (
        <ExportModal
          sheet={activeSheet}
          settings={project.settings}
          onClose={() => setShowExportModal(false)}
          onNotify={store.showToast}
        />
      )}
      {showShortcutsModal && <ShortcutsModal onClose={() => setShowShortcutsModal(false)} />}

      {pendingReplaceAction && (
        <NewProjectModal
          mode={pendingReplaceAction.kind}
          targetProjectName={
            pendingReplaceAction.kind === 'open_cloud'
              ? pendingReplaceAction.projectName
              : undefined
          }
          openTabCount={resolveOpenTabIds(project).length}
          projectName={project.name}
          userLoggedIn={Boolean(cloudSync.user)}
          linkedProjectId={cloudSync.syncState.projectId}
          syncStatus={cloudSync.syncState.status}
          busy={cloudSync.busyAction}
          onChoice={(choice: NewProjectChoice) => {
            void (async () => {
              const action = pendingReplaceAction;
              if (choice === 'cancel' || !action) {
                setPendingReplaceAction(null);
                return;
              }
              const finishReplace = async (msg: string) => {
                if (action.kind === 'load_sample') {
                  pristineBlankFpRef.current = null;
                  cloudSync.detachToLocal();
                  store.loadSamples();
                  setPendingReplaceAction(null);
                  if (msg) store.showToast(msg);
                } else if (action.kind === 'open_cloud') {
                  pristineBlankFpRef.current = null;
                  setPendingReplaceAction(null);
                  await cloudSync.openCloudProject(action.projectId);
                  if (msg) store.showToast(msg);
                } else {
                  const blank = createBlankAnalogProject(project.settings);
                  pristineBlankFpRef.current = JSON.stringify(blank);
                  cloudSync.detachToLocal();
                  store.replaceProjectDocument(blank);
                  setPendingReplaceAction(null);
                  if (msg) store.showToast(msg);
                }
              };
              const doneLabel =
                action.kind === 'load_sample'
                  ? 'サンプルを読み込みました'
                  : action.kind === 'open_cloud'
                    ? `クラウドプロジェクト「${action.projectName ?? ''}」を開きました`
                    : '新規プロジェクトを作成しました';
              if (choice === 'save_cloud') {
                const saved = await cloudSync.saveToCloudNow();
                if (saved) await finishReplace(`クラウドへ保存し、${doneLabel}`);
                return;
              }
              if (choice === 'save_local') {
                store.saveProjectToFile();
                await finishReplace(`ローカルへ保存し、${doneLabel}`);
                return;
              }
              await finishReplace(
                action.kind === 'load_sample'
                  ? '前のタブを閉じてサンプルを読み込みました'
                  : action.kind === 'open_cloud'
                    ? ''
                    : '前のプロジェクトを破棄し、新規プロジェクトを作成しました',
              );
            })();
          }}
        />
      )}

      {showConflictModal && cloudSync.syncState.conflict && (
        <CloudConflictModal
          conflict={cloudSync.syncState.conflict}
          currentProjectName={project.name}
          busy={cloudSync.busyAction}
          onResolve={(choice, newName) => void cloudSync.resolveConflict(choice, newName)}
          onClose={() => setShowConflictModal(false)}
        />
      )}

      {/* Toast */}
      {store.toast && <div className="toast-pill">{store.toast}</div>}
    </div>
  );
};
