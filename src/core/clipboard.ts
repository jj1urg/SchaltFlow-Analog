import { nextRefDes } from './catalog';
import type { ComponentInstance, SheetDocument, Wire } from './types';

export interface SchematicClipboard {
  components: ComponentInstance[];
  wires: Wire[];
  /** True when populated by Ctrl+X (first paste restores at original coordinates). */
  fromCut?: boolean;
  /** Number of times this clipboard snapshot has already been pasted (for cascading offsets). */
  pasteCount: number;
}

/** Compute cascading X/Y offset for consecutive pastes (cut: 0, 40, 80...; copy: 40, 80, 120...). */
export function computeNextPasteOffset(clipboard: SchematicClipboard, step = 40): number {
  const index = clipboard.fromCut ? clipboard.pasteCount : clipboard.pasteCount + 1;
  return index * step;
}

/** Snapshot selected components and any explicitly selected or internally connecting wires. */
export function buildSelectionClipboard(
  sheet: SheetDocument,
  selectedComponentIds: ReadonlySet<string>,
  selectedWireIds: ReadonlySet<string>,
  fromCut = false,
): SchematicClipboard {
  const components = sheet.components
    .filter((c) => selectedComponentIds.has(c.id))
    .map((c) => JSON.parse(JSON.stringify(c)) as ComponentInstance);

  const wires = sheet.wires
    .filter(
      (w) =>
        selectedWireIds.has(w.id) ||
        (w.from &&
          selectedComponentIds.has(w.from.componentId) &&
          w.to &&
          selectedComponentIds.has(w.to.componentId)),
    )
    .map((w) => JSON.parse(JSON.stringify(w)) as Wire);

  return { components, wires, fromCut, pasteCount: 0 };
}

/** Return a new SheetDocument with the selected components and attached/selected wires removed. */
export function cutSelectionFromSheet(
  sheet: SheetDocument,
  selectedComponentIds: ReadonlySet<string>,
  selectedWireIds: ReadonlySet<string>,
  keepWires = false,
): SheetDocument {
  const components = sheet.components.filter((c) => !selectedComponentIds.has(c.id));
  const wires = keepWires
    ? sheet.wires
        .filter((w) => !selectedWireIds.has(w.id))
        .map((w) => ({
          ...w,
          from: w.from && selectedComponentIds.has(w.from.componentId) ? undefined : w.from,
          to: w.to && selectedComponentIds.has(w.to.componentId) ? undefined : w.to,
        }))
    : sheet.wires.filter(
        (w) =>
          !selectedWireIds.has(w.id) &&
          !(w.from && selectedComponentIds.has(w.from.componentId)) &&
          !(w.to && selectedComponentIds.has(w.to.componentId)),
      );

  return {
    ...sheet,
    components,
    wires,
  };
}

/** Paste clipboard components & wires into a sheet, remapping IDs and RefDes cleanly. */
export function pasteClipboardIntoSheet(
  sheet: SheetDocument,
  clipboard: SchematicClipboard,
  offset: number,
  generateId: (prefix: 'c' | 'w', index: number) => string,
): { sheet: SheetDocument; newCompIds: Set<string>; newWireIds: Set<string> } {
  const nextComponents = sheet.components.slice();
  const nextWires = sheet.wires.slice();
  const idMap = new Map<string, string>();
  const newCompIds = new Set<string>();
  const newWireIds = new Set<string>();

  clipboard.components.forEach((orig, idx) => {
    const nid = generateId('c', idx);
    idMap.set(orig.id, nid);
    const clone: ComponentInstance = {
      ...(JSON.parse(JSON.stringify(orig)) as ComponentInstance),
      id: nid,
      x: orig.x + offset,
      y: orig.y + offset,
      refDes: nextRefDes(orig.type, nextComponents),
    };
    nextComponents.push(clone);
    newCompIds.add(nid);
  });

  clipboard.wires.forEach((ow, idx) => {
    const nwId = generateId('w', idx);
    const nw: Wire = {
      ...(JSON.parse(JSON.stringify(ow)) as Wire),
      id: nwId,
      from:
        ow.from && idMap.has(ow.from.componentId)
          ? { componentId: idMap.get(ow.from.componentId)!, pinId: ow.from.pinId }
          : undefined,
      to:
        ow.to && idMap.has(ow.to.componentId)
          ? { componentId: idMap.get(ow.to.componentId)!, pinId: ow.to.pinId }
          : undefined,
      points: ow.points.map((p) => ({ x: p.x + offset, y: p.y + offset })),
    };
    nextWires.push(nw);
    newWireIds.add(nwId);
  });

  return {
    sheet: { ...sheet, components: nextComponents, wires: nextWires },
    newCompIds,
    newWireIds,
  };
}
