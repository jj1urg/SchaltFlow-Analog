import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  COMPONENT_CATALOG,
  getComponentPins,
  getPinWorldPos,
  getPinWorldSide,
  GRID_SIZE,
  nextRefDes,
  snapToGrid,
} from '../core/catalog';
import {
  buildSelectionClipboard,
  computeNextPasteOffset,
  cutSelectionFromSheet,
  pasteClipboardIntoSheet,
  SchematicClipboard,
} from '../core/clipboard';
import { rerouteWiresForComponents, routeWire, simplifyPolyline } from '../core/routing';
import { createSampleProject } from '../core/samples';
import { reorderIdList, resolveOpenTabIds } from '../core/tabs';
import {
  ComponentInstance,
  ComponentProps,
  ComponentType,
  PinRef,
  PinSide,
  Point,
  ProjectDocument,
  ProjectSettings,
  Rotation,
  SheetDocument,
  Wire,
} from '../core/types';

const STORAGE_KEY = 'schaltflow-analog:project';
const MAX_HISTORY = 60;

function makeId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}

function cloneProject(proj: ProjectDocument): ProjectDocument {
  return JSON.parse(JSON.stringify(proj)) as ProjectDocument;
}

function loadInitialProjectState(): { project: ProjectDocument; fromLocalStorage: boolean } {
  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as ProjectDocument;
        if (parsed && parsed.sheets && Object.keys(parsed.sheets).length > 0) {
          const fallback = createSampleProject().settings;
          return {
            project: {
              ...parsed,
              settings: { ...fallback, ...parsed.settings },
            },
            fromLocalStorage: true,
          };
        }
      }
    } catch {
      // ignore corrupted storage
    }
  }
  return { project: createSampleProject(), fromLocalStorage: false };
}

export function useSchematicStore() {
  const initialStateRef = useRef<{ project: ProjectDocument; fromLocalStorage: boolean } | null>(
    null,
  );
  if (!initialStateRef.current) {
    initialStateRef.current = loadInitialProjectState();
  }
  const [project, setProject] = useState<ProjectDocument>(initialStateRef.current.project);
  const hasInitialLocalWork = initialStateRef.current.fromLocalStorage;
  const [selectedComponentIds, setSelectedComponentIds] = useState<Set<string>>(() => new Set());
  const [selectedWireIds, setSelectedWireIds] = useState<Set<string>>(() => new Set());
  const [toast, setToast] = useState<string | null>(null);

  const historyRef = useRef<ProjectDocument[]>([]);
  const futureRef = useRef<ProjectDocument[]>([]);
  const [historyTick, setHistoryTick] = useState(0);
  const clipboardRef = useRef<SchematicClipboard | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  // Auto-save to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(project));
    } catch {
      // ignore quota errors
    }
  }, [project]);

  const activeSheet: SheetDocument | null = useMemo(() => {
    if (!project.activeSheetId) return null;
    return project.sheets[project.activeSheetId] ?? null;
  }, [project.activeSheetId, project.sheets]);

  const mutateProject = useCallback(
    (updater: (draft: ProjectDocument) => void, recordHistory = true) => {
      setProject((prev) => {
        if (recordHistory) {
          historyRef.current = [
            ...historyRef.current.slice(-(MAX_HISTORY - 1)),
            cloneProject(prev),
          ];
          futureRef.current = [];
          setHistoryTick((t) => t + 1);
        }
        const next = cloneProject(prev);
        updater(next);
        return next;
      });
    },
    [],
  );

  const undo = useCallback(() => {
    if (historyRef.current.length === 0) return;
    setProject((cur) => {
      const prev = historyRef.current.pop()!;
      futureRef.current.push(cloneProject(cur));
      setHistoryTick((t) => t + 1);
      return prev;
    });
    setSelectedComponentIds(new Set());
    setSelectedWireIds(new Set());
  }, []);

  const redo = useCallback(() => {
    if (futureRef.current.length === 0) return;
    setProject((cur) => {
      const next = futureRef.current.pop()!;
      historyRef.current.push(cloneProject(cur));
      setHistoryTick((t) => t + 1);
      return next;
    });
    setSelectedComponentIds(new Set());
    setSelectedWireIds(new Set());
  }, []);

  const canUndo = historyTick >= 0 && historyRef.current.length > 0;
  const canRedo = historyTick >= 0 && futureRef.current.length > 0;

  const updateSettings = useCallback(
    (patch: Partial<ProjectSettings>) => {
      mutateProject((d) => {
        d.settings = { ...d.settings, ...patch };
      }, false);
    },
    [mutateProject],
  );

  const renameProject = useCallback(
    (name: string) => {
      mutateProject((d) => {
        d.name = name;
      }, false);
    },
    [mutateProject],
  );

  const selectSheet = useCallback((id: string) => {
    setProject((prev) => {
      if (!prev.sheets[id]) return prev;
      const open = resolveOpenTabIds(prev);
      const nextOpen = open.includes(id) ? open : [...open, id];
      return { ...prev, activeSheetId: id, openTabIds: nextOpen };
    });
    setSelectedComponentIds(new Set());
    setSelectedWireIds(new Set());
  }, []);

  const addSheet = useCallback(() => {
    const id = makeId('sheet');
    mutateProject((d) => {
      const count = Object.keys(d.sheets).length + 1;
      d.sheets[id] = {
        id,
        name: `回路図 ${count}`,
        components: [],
        wires: [],
      };
      const open = resolveOpenTabIds(d);
      d.openTabIds = [...open, id];
      d.activeSheetId = id;
    });
    setSelectedComponentIds(new Set());
    setSelectedWireIds(new Set());
  }, [mutateProject]);

  const renameSheet = useCallback(
    (sheetId: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      mutateProject((d) => {
        if (d.sheets[sheetId]) d.sheets[sheetId].name = trimmed;
      });
    },
    [mutateProject],
  );

  const closeSheetTab = useCallback(
    (sheetId: string) => {
      mutateProject((d) => {
        const open = resolveOpenTabIds(d).filter((id) => id !== sheetId);
        d.openTabIds = open;
        if (d.activeSheetId === sheetId) {
          d.activeSheetId = open.length > 0 ? open[open.length - 1] : null;
        }
      }, false);
      setSelectedComponentIds(new Set());
      setSelectedWireIds(new Set());
    },
    [mutateProject],
  );

  const reorderTabs = useCallback(
    (fromId: string, toId: string, position: 'before' | 'after') => {
      mutateProject((d) => {
        d.openTabIds = reorderIdList(resolveOpenTabIds(d), fromId, toId, position);
      }, false);
    },
    [mutateProject],
  );

  const addComponentAt = useCallback(
    (type: ComponentType, rawX: number, rawY: number) => {
      const entry = COMPONENT_CATALOG[type];
      let newId = '';
      mutateProject((d) => {
        if (!d.activeSheetId || !d.sheets[d.activeSheetId]) return;
        const sheet = d.sheets[d.activeSheetId];
        const gs = d.settings.gridSize || GRID_SIZE;
        const x = d.settings.routeMode === 'grid' ? snapToGrid(rawX, gs) : Math.round(rawX);
        const y = d.settings.routeMode === 'grid' ? snapToGrid(rawY, gs) : Math.round(rawY);
        newId = makeId('c');
        sheet.components.push({
          id: newId,
          type,
          x,
          y,
          rotation: 0,
          refDes: nextRefDes(type, sheet.components),
          value: entry.defaultValue,
          props: { ...entry.defaultProps },
        });
      });
      if (newId) {
        setSelectedComponentIds(new Set([newId]));
        setSelectedWireIds(new Set());
      }
    },
    [mutateProject],
  );

  const replaceComponent = useCallback(
    (componentId: string, newType: ComponentType) => {
      const entry = COMPONENT_CATALOG[newType];
      mutateProject((d) => {
        if (!d.activeSheetId) return;
        const sheet = d.sheets[d.activeSheetId];
        if (!sheet) return;
        const idx = sheet.components.findIndex((c) => c.id === componentId);
        if (idx === -1) return;
        const old = sheet.components[idx];
        const oldPins = getComponentPins(old);
        const replaced: ComponentInstance = {
          ...old,
          type: newType,
          refDes:
            old.type === newType
              ? old.refDes
              : nextRefDes(
                  newType,
                  sheet.components.filter((c) => c.id !== componentId),
                ),
          value: entry.defaultValue || old.value,
          props: { ...entry.defaultProps },
        };
        const newPins = getComponentPins(replaced);
        sheet.components[idx] = replaced;

        // Remap connected wires by matching pin index/position
        const oldPinIdx = new Map(oldPins.map((p, i) => [p.id, i]));
        for (const w of sheet.wires) {
          if (w.from?.componentId === componentId) {
            const oi = oldPinIdx.get(w.from.pinId) ?? 0;
            const mapped = newPins[oi];
            if (mapped) w.from = { componentId, pinId: mapped.id };
            else w.from = undefined;
          }
          if (w.to?.componentId === componentId) {
            const oi = oldPinIdx.get(w.to.pinId) ?? 0;
            const mapped = newPins[oi];
            if (mapped) w.to = { componentId, pinId: mapped.id };
            else w.to = undefined;
          }
        }
        sheet.wires = rerouteWiresForComponents(
          sheet,
          new Set([componentId]),
          d.settings.routeMode,
          d.settings.gridSize,
        );
      });
      showToast(`${entry.name} に差し替えました（配線維持）`);
    },
    [mutateProject, showToast],
  );

  const resizeFrame = useCallback(
    (id: string, x: number, y: number, width: number, height: number, recordHistory: boolean) => {
      mutateProject(
        (d) => {
          if (!d.activeSheetId) return;
          const sheet = d.sheets[d.activeSheetId];
          const comp = sheet?.components.find((c) => c.id === id);
          if (!comp || comp.type !== 'FRAME_BOX') return;
          comp.x = x;
          comp.y = y;
          const rotated = comp.rotation === 90 || comp.rotation === 270;
          comp.props = {
            ...comp.props,
            frameWidth: rotated ? height : width,
            frameHeight: rotated ? width : height,
          };
        },
        { recordHistory },
      );
    },
    [mutateProject],
  );

  const moveComponents = useCallback(
    (positions: Map<string, Point>, recordHistory: boolean) => {
      mutateProject((d) => {
        if (!d.activeSheetId) return;
        const sheet = d.sheets[d.activeSheetId];
        if (!sheet) return;
        const moved = new Set<string>();
        for (const comp of sheet.components) {
          const p = positions.get(comp.id);
          if (p) {
            comp.x = p.x;
            comp.y = p.y;
            moved.add(comp.id);
          }
        }
        if (moved.size > 0) {
          sheet.wires = rerouteWiresForComponents(
            sheet,
            moved,
            d.settings.routeMode,
            d.settings.gridSize,
          );
        }
      }, recordHistory);
    },
    [mutateProject],
  );

  const updateComponent = useCallback(
    (
      componentId: string,
      patch: Partial<Pick<ComponentInstance, 'refDes' | 'value' | 'rotation' | 'flipX' | 'flipY'>>,
      propsPatch?: Partial<ComponentProps>,
    ) => {
      mutateProject((d) => {
        if (!d.activeSheetId) return;
        const sheet = d.sheets[d.activeSheetId];
        if (!sheet) return;
        const comp = sheet.components.find((c) => c.id === componentId);
        if (!comp) return;
        const geoChanged =
          patch.rotation !== undefined ||
          patch.flipX !== undefined ||
          patch.flipY !== undefined ||
          propsPatch?.opampPowerPins !== undefined ||
          propsPatch?.opampSwapInputs !== undefined;
        Object.assign(comp, patch);
        if (propsPatch) {
          comp.props = { ...comp.props, ...propsPatch };
        }
        if (geoChanged) {
          sheet.wires = rerouteWiresForComponents(
            sheet,
            new Set([componentId]),
            d.settings.routeMode,
            d.settings.gridSize,
          );
        }
      });
    },
    [mutateProject],
  );

  const rotateSelected = useCallback(
    (ids?: Set<string>) => {
      const targetIds = ids ?? selectedComponentIds;
      if (targetIds.size === 0) return;
      mutateProject((d) => {
        if (!d.activeSheetId) return;
        const sheet = d.sheets[d.activeSheetId];
        if (!sheet) return;
        for (const comp of sheet.components) {
          if (targetIds.has(comp.id)) {
            comp.rotation = ((comp.rotation + 90) % 360) as Rotation;
          }
        }
        sheet.wires = rerouteWiresForComponents(
          sheet,
          targetIds,
          d.settings.routeMode,
          d.settings.gridSize,
        );
      });
    },
    [mutateProject, selectedComponentIds],
  );

  const flipSelected = useCallback(
    (axis: 'x' | 'y', ids?: Set<string>) => {
      const targetIds = ids ?? selectedComponentIds;
      if (targetIds.size === 0) return;
      mutateProject((d) => {
        if (!d.activeSheetId) return;
        const sheet = d.sheets[d.activeSheetId];
        if (!sheet) return;
        for (const comp of sheet.components) {
          if (targetIds.has(comp.id)) {
            if (axis === 'x') comp.flipX = !comp.flipX;
            else comp.flipY = !comp.flipY;
          }
        }
        sheet.wires = rerouteWiresForComponents(
          sheet,
          targetIds,
          d.settings.routeMode,
          d.settings.gridSize,
        );
      });
    },
    [mutateProject, selectedComponentIds],
  );

  const addWire = useCallback(
    (
      startPt: Point,
      endPt: Point,
      from?: PinRef,
      to?: PinRef,
      startSide?: PinSide,
      endSide?: PinSide,
      customPoints?: Point[],
    ) => {
      mutateProject((d) => {
        if (!d.activeSheetId) return;
        const sheet = d.sheets[d.activeSheetId];
        if (!sheet) return;
        const pts =
          customPoints && customPoints.length >= 2
            ? simplifyPolyline(customPoints)
            : routeWire(startPt, endPt, sheet, {
                startSide,
                endSide,
                routeMode: d.settings.routeMode,
                fromPin: from,
                toPin: to,
                gridSize: d.settings.gridSize,
              });
        if (pts.length < 2) return;
        sheet.wires.push({
          id: makeId('w'),
          from,
          to,
          points: pts,
        });
      });
    },
    [mutateProject],
  );

  const extendFloatingWire = useCallback(
    (
      wireId: string,
      end: 'start' | 'end',
      targetPt: Point,
      targetPin?: PinRef,
      targetSide?: PinSide,
      customPoints?: Point[],
      targetFloatingEnd?: { wireId: string; end: 'start' | 'end' },
    ) => {
      mutateProject((d) => {
        if (!d.activeSheetId) return;
        const sheet = d.sheets[d.activeSheetId];
        if (!sheet) return;
        const wire = sheet.wires.find((w) => w.id === wireId);
        if (!wire || wire.points.length < 2) return;
        const tipPt = end === 'start' ? wire.points[0] : wire.points[wire.points.length - 1];
        const segPts =
          customPoints && customPoints.length >= 2
            ? simplifyPolyline(customPoints)
            : routeWire(tipPt, targetPt, sheet, {
                endSide: targetSide,
                routeMode: d.settings.routeMode,
                toPin: targetPin,
                ignoreWireId: wireId,
                gridSize: d.settings.gridSize,
              });

        if (targetFloatingEnd && targetFloatingEnd.wireId !== wireId) {
          const otherIdx = sheet.wires.findIndex((w) => w.id === targetFloatingEnd.wireId);
          if (otherIdx !== -1) {
            const other = sheet.wires[otherIdx];
            const firstPts = end === 'end' ? wire.points : [...wire.points].reverse();
            const firstPin = end === 'end' ? wire.from : wire.to;
            const secondPts =
              targetFloatingEnd.end === 'start' ? other.points : [...other.points].reverse();
            const secondPin = targetFloatingEnd.end === 'start' ? other.to : other.from;
            wire.points = simplifyPolyline([
              ...firstPts,
              ...segPts.slice(1),
              ...secondPts.slice(1),
            ]);
            wire.from = firstPin;
            wire.to = secondPin;
            if (!wire.netLabel && other.netLabel) wire.netLabel = other.netLabel;
            if ((!wire.lineStyle || wire.lineStyle === 'solid') && other.lineStyle) {
              wire.lineStyle = other.lineStyle;
            }
            sheet.wires.splice(otherIdx, 1);
            return;
          }
        }

        if (end === 'end') {
          wire.points = simplifyPolyline([...wire.points, ...segPts.slice(1)]);
          if (targetPin) wire.to = targetPin;
        } else {
          wire.points = simplifyPolyline([...[...segPts].reverse(), ...wire.points.slice(1)]);
          if (targetPin) wire.from = targetPin;
        }
      });
    },
    [mutateProject],
  );

  const updateWirePoints = useCallback(
    (wireId: string, points: Point[], recordHistory: boolean) => {
      mutateProject((d) => {
        if (!d.activeSheetId) return;
        const sheet = d.sheets[d.activeSheetId];
        if (!sheet) return;
        const w = sheet.wires.find((x) => x.id === wireId);
        if (!w) return;
        w.points = simplifyPolyline(points);
        w.manual = true;
      }, recordHistory);
    },
    [mutateProject],
  );

  const updateWire = useCallback(
    (
      wireId: string | Iterable<string>,
      patch: Partial<Pick<Wire, 'netLabel' | 'arrow' | 'lineStyle'>>,
    ) => {
      mutateProject((d) => {
        if (!d.activeSheetId) return;
        const sheet = d.sheets[d.activeSheetId];
        if (!sheet) return;
        const targetIds = typeof wireId === 'string' ? new Set([wireId]) : new Set(wireId);
        for (const w of sheet.wires) {
          if (targetIds.has(w.id)) {
            Object.assign(w, patch);
          }
        }
      });
    },
    [mutateProject],
  );

  const rerouteWire = useCallback(
    (wireId?: string) => {
      mutateProject((d) => {
        if (!d.activeSheetId) return;
        const sheet = d.sheets[d.activeSheetId];
        if (!sheet) return;
        const targets = wireId ? sheet.wires.filter((w) => w.id === wireId) : sheet.wires;
        for (const w of targets) {
          const fromComp = w.from
            ? sheet.components.find((c) => c.id === w.from!.componentId)
            : undefined;
          const fromPin = fromComp
            ? getComponentPins(fromComp).find((p) => p.id === w.from!.pinId)
            : undefined;
          const toComp = w.to
            ? sheet.components.find((c) => c.id === w.to!.componentId)
            : undefined;
          const toPin = toComp
            ? getComponentPins(toComp).find((p) => p.id === w.to!.pinId)
            : undefined;
          const startPt = fromComp && fromPin ? getPinWorldPos(fromComp, fromPin) : w.points[0];
          const endPt =
            toComp && toPin ? getPinWorldPos(toComp, toPin) : w.points[w.points.length - 1];
          w.points = routeWire(startPt, endPt, sheet, {
            startSide: fromComp && fromPin ? getPinWorldSide(fromComp, fromPin) : undefined,
            endSide: toComp && toPin ? getPinWorldSide(toComp, toPin) : undefined,
            routeMode: d.settings.routeMode,
            fromPin: w.from,
            toPin: w.to,
            netLabel: w.netLabel,
            ignoreWireId: w.id,
            gridSize: d.settings.gridSize,
          });
          w.manual = false;
        }
      });
      showToast(wireId ? '配線を再レイアウトしました' : '全配線を再レイアウトしました');
    },
    [mutateProject, showToast],
  );

  const deleteSelection = useCallback(
    (compIds?: Set<string>, wireIds?: Set<string>, keepWires = false) => {
      const cIds = compIds ?? selectedComponentIds;
      const wIds = wireIds ?? selectedWireIds;
      if (cIds.size === 0 && wIds.size === 0) return;
      mutateProject((d) => {
        if (!d.activeSheetId) return;
        const sheet = d.sheets[d.activeSheetId];
        if (!sheet) return;
        sheet.components = sheet.components.filter((c) => !cIds.has(c.id));
        if (keepWires) {
          sheet.wires = sheet.wires
            .filter((w) => !wIds.has(w.id))
            .map((w) => ({
              ...w,
              from: w.from && cIds.has(w.from.componentId) ? undefined : w.from,
              to: w.to && cIds.has(w.to.componentId) ? undefined : w.to,
            }));
        } else {
          sheet.wires = sheet.wires.filter(
            (w) =>
              !wIds.has(w.id) &&
              !(w.from && cIds.has(w.from.componentId)) &&
              !(w.to && cIds.has(w.to.componentId)),
          );
        }
      });
      setSelectedComponentIds(new Set());
      setSelectedWireIds(new Set());
    },
    [mutateProject, selectedComponentIds, selectedWireIds],
  );

  const copySelection = useCallback(() => {
    if (!activeSheet) return;
    if (selectedComponentIds.size === 0 && selectedWireIds.size === 0) return;
    const clip = buildSelectionClipboard(activeSheet, selectedComponentIds, selectedWireIds, false);
    clipboardRef.current = clip;
    showToast(`${clip.components.length} 素子・${clip.wires.length} 配線をコピーしました`);
  }, [activeSheet, selectedComponentIds, selectedWireIds, showToast]);

  const cutSelection = useCallback(() => {
    if (!activeSheet) return;
    if (selectedComponentIds.size === 0 && selectedWireIds.size === 0) return;
    const clip = buildSelectionClipboard(activeSheet, selectedComponentIds, selectedWireIds, true);
    clipboardRef.current = clip;
    mutateProject((d) => {
      if (!d.activeSheetId) return;
      const sheet = d.sheets[d.activeSheetId];
      if (!sheet) return;
      d.sheets[d.activeSheetId] = cutSelectionFromSheet(
        sheet,
        selectedComponentIds,
        selectedWireIds,
      );
    });
    setSelectedComponentIds(new Set());
    setSelectedWireIds(new Set());
    showToast(`${clip.components.length} 素子・${clip.wires.length} 配線を切り取りました`);
  }, [activeSheet, selectedComponentIds, selectedWireIds, mutateProject, showToast]);

  const pasteSelection = useCallback(
    (offset?: number) => {
      const clip = clipboardRef.current;
      if (!clip || (clip.components.length === 0 && clip.wires.length === 0)) return;
      const effectiveOffset = offset ?? computeNextPasteOffset(clip, 40);
      clipboardRef.current = { ...clip, pasteCount: clip.pasteCount + 1 };
      let newCompIds = new Set<string>();
      let newWireIds = new Set<string>();
      mutateProject((d) => {
        if (!d.activeSheetId) return;
        const sheet = d.sheets[d.activeSheetId];
        if (!sheet) return;
        const res = pasteClipboardIntoSheet(sheet, clip, effectiveOffset, (prefix) =>
          makeId(prefix),
        );
        d.sheets[d.activeSheetId] = res.sheet;
        newCompIds = res.newCompIds;
        newWireIds = res.newWireIds;
      });
      setSelectedComponentIds(newCompIds);
      setSelectedWireIds(newWireIds);
    },
    [mutateProject],
  );

  const duplicateSelection = useCallback(() => {
    copySelection();
    pasteSelection(40);
  }, [copySelection, pasteSelection]);

  const selectAll = useCallback(() => {
    if (!activeSheet) return;
    setSelectedComponentIds(new Set(activeSheet.components.map((c) => c.id)));
    setSelectedWireIds(new Set(activeSheet.wires.map((w) => w.id)));
  }, [activeSheet]);

  const alignToGrid = useCallback(() => {
    mutateProject((d) => {
      if (!d.activeSheetId) return;
      const sheet = d.sheets[d.activeSheetId];
      if (!sheet) return;
      const gs = d.settings.gridSize || GRID_SIZE;
      const moved = new Set<string>();
      for (const c of sheet.components) {
        c.x = snapToGrid(c.x, gs);
        c.y = snapToGrid(c.y, gs);
        moved.add(c.id);
      }
      sheet.wires = rerouteWiresForComponents(sheet, moved, 'grid', gs);
    });
    showToast('全素子をグリッドへ整列しました');
  }, [mutateProject, showToast]);

  const saveProjectToFile = useCallback(() => {
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeName = (project.name || 'schematic').replace(
      /[^\w\u3040-\u30ff\u4e00-\u9fff-]+/g,
      '_',
    );
    a.download = `${safeName}.sfanalog.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('プロジェクト (.sfanalog.json) を保存しました');
  }, [project, showToast]);

  const replaceProjectDocument = useCallback((nextDoc: ProjectDocument) => {
    if (!nextDoc || !nextDoc.sheets || Object.keys(nextDoc.sheets).length === 0) {
      throw new Error('有効な SchaltFlow Analog データ形式ではありません');
    }
    const defaults = createSampleProject().settings;
    historyRef.current = [];
    futureRef.current = [];
    setHistoryTick((t) => t + 1);
    setProject({
      ...nextDoc,
      settings: { ...defaults, ...nextDoc.settings },
    });
    setSelectedComponentIds(new Set());
    setSelectedWireIds(new Set());
  }, []);

  const loadProjectFromFile = useCallback(
    (file: File) => {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const text = typeof reader.result === 'string' ? reader.result : '';
          const parsed = JSON.parse(text) as ProjectDocument;
          if (!parsed || !parsed.sheets || Object.keys(parsed.sheets).length === 0) {
            showToast(
              '有効な SchaltFlow Analog ファイル (.sfanalog.json / .lacirc.json) ではありません',
            );
            return;
          }
          replaceProjectDocument(parsed);
          showToast(`${file.name} を読み込みました`);
        } catch {
          showToast('JSON の読み込みに失敗しました');
        }
      };
      reader.readAsText(file);
    },
    [replaceProjectDocument, showToast],
  );

  const loadSamples = useCallback(() => {
    const sample = createSampleProject();
    historyRef.current = [...historyRef.current.slice(-(MAX_HISTORY - 1)), cloneProject(project)];
    futureRef.current = [];
    setHistoryTick((t) => t + 1);
    setProject(sample);
    setSelectedComponentIds(new Set());
    setSelectedWireIds(new Set());
    showToast('サンプル回路集を読み込みました');
  }, [project, showToast]);

  return {
    project,
    hasInitialLocalWork,
    activeSheet,
    selectedComponentIds,
    setSelectedComponentIds,
    selectedWireIds,
    setSelectedWireIds,
    toast,
    showToast,
    canUndo,
    canRedo,
    undo,
    redo,
    updateSettings,
    renameProject,
    selectSheet,
    addSheet,
    renameSheet,
    closeSheetTab,
    reorderTabs,
    addComponentAt,
    replaceComponent,
    moveComponents,
    resizeFrame,
    updateComponent,
    rotateSelected,
    flipSelected,
    addWire,
    extendFloatingWire,
    updateWirePoints,
    updateWire,
    rerouteWire,
    deleteSelection,
    copySelection,
    cutSelection,
    pasteSelection,
    duplicateSelection,
    selectAll,
    alignToGrid,
    saveProjectToFile,
    replaceProjectDocument,
    loadProjectFromFile,
    loadSamples,
  };
}
