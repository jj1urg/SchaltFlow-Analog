import React, { useEffect, useRef } from 'react';
import {
  Copy,
  FlipHorizontal2,
  FlipVertical2,
  Grid,
  Maximize2,
  MoreHorizontal,
  RefreshCw,
  RotateCw,
  Scissors,
  Tag,
  Trash2,
} from 'lucide-react';
import { COMPONENT_CATALOG, getCompatibleReplacementTypes } from '../core/catalog';
import { ComponentInstance, ComponentType, Wire, WireLineStyle } from '../core/types';

export interface ContextMenuState {
  x: number;
  y: number;
  target:
    | { kind: 'canvas' }
    | { kind: 'component'; component: ComponentInstance }
    | { kind: 'wire'; wire: Wire };
}

interface ContextMenuProps {
  menu: ContextMenuState;
  onClose: () => void;
  onRotate: () => void;
  onFlipX: () => void;
  onFlipY: () => void;
  onDuplicate: () => void;
  onCopy: () => void;
  onCut: () => void;
  onPaste: () => void;
  onDelete: (keepWires?: boolean) => void;
  onReplaceComponent: (componentId: string, newType: ComponentType) => void;
  onEditWireLabel: (wire: Wire) => void;
  onSetWireLineStyle: (wireId: string, lineStyle: WireLineStyle) => void;
  onRerouteWire: (wireId?: string) => void;
  onAlignToGrid: () => void;
  onFitView: () => void;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({
  menu,
  onClose,
  onRotate,
  onFlipX,
  onFlipY,
  onDuplicate,
  onCopy,
  onCut,
  onPaste,
  onDelete,
  onReplaceComponent,
  onEditWireLabel,
  onSetWireLineStyle,
  onRerouteWire,
  onAlignToGrid,
  onFitView,
}) => {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('touchstart', onDown, { passive: true });
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('touchstart', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const left = Math.max(
    8,
    Math.min(menu.x, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 240),
  );
  const top = Math.max(
    8,
    Math.min(menu.y, (typeof window !== 'undefined' ? window.innerHeight : 800) - 340),
  );

  const act = (fn: () => void) => () => {
    fn();
    onClose();
  };

  return (
    <div ref={ref} className="context-menu" style={{ left, top }}>
      {menu.target.kind === 'component' && (
        <>
          <div className="context-header">{COMPONENT_CATALOG[menu.target.component.type].name}</div>
          <button className="context-item" onClick={act(onRotate)}>
            <RotateCw size={14} /> <span>90° 回転</span> <kbd>R</kbd>
          </button>
          <button className="context-item" onClick={act(onFlipX)}>
            <FlipHorizontal2 size={14} /> <span>左右反転</span> <kbd>H</kbd>
          </button>
          <button className="context-item" onClick={act(onFlipY)}>
            <FlipVertical2 size={14} /> <span>上下反転</span> <kbd>V</kbd>
          </button>
          <div className="context-sep" />
          <button className="context-item" onClick={act(onCut)}>
            <Scissors size={14} /> <span>切り取り</span> <kbd>Ctrl+X</kbd>
          </button>
          <button className="context-item" onClick={act(onCopy)}>
            <Copy size={14} /> <span>コピー</span> <kbd>Ctrl+C</kbd>
          </button>
          <button className="context-item" onClick={act(onDuplicate)}>
            <Copy size={14} /> <span>複製</span> <kbd>Ctrl+D</kbd>
          </button>
          {(() => {
            const repls = getCompatibleReplacementTypes(menu.target.component.type).slice(0, 4);
            if (repls.length === 0) return null;
            return (
              <>
                <div className="context-sep" />
                <div className="context-sublabel">パーツ差し替え (配線維持)</div>
                {repls.map((t) => (
                  <button
                    key={t}
                    className="context-item"
                    onClick={act(() =>
                      onReplaceComponent(
                        menu.target.kind === 'component' ? menu.target.component.id : '',
                        t,
                      ),
                    )}
                  >
                    <RefreshCw size={13} /> <span>{COMPONENT_CATALOG[t].name}</span>
                  </button>
                ))}
              </>
            );
          })()}
          <div className="context-sep" />
          <button className="context-item" onClick={act(() => onDelete(true))}>
            <Trash2 size={14} /> <span>配線を残して削除</span>
          </button>
          <button className="context-item danger" onClick={act(() => onDelete(false))}>
            <Trash2 size={14} /> <span>削除</span> <kbd>Del</kbd>
          </button>
        </>
      )}

      {menu.target.kind === 'wire' && (
        <>
          <div className="context-header">配線</div>
          <button
            className="context-item"
            onClick={act(() =>
              onEditWireLabel(menu.target.kind === 'wire' ? menu.target.wire : ({} as Wire)),
            )}
          >
            <Tag size={14} /> <span>ネットラベルを編集</span> <kbd>L</kbd>
          </button>
          <button
            className="context-item"
            onClick={act(() => {
              if (menu.target.kind !== 'wire') return;
              const next: WireLineStyle =
                menu.target.wire.lineStyle === 'dashed' ? 'solid' : 'dashed';
              onSetWireLineStyle(menu.target.wire.id, next);
            })}
          >
            <MoreHorizontal size={14} />{' '}
            <span>
              {menu.target.wire.lineStyle === 'dashed' ? '実線に戻す' : '破線 (省略) に切替'}
            </span>
          </button>
          <button
            className="context-item"
            onClick={act(() =>
              onRerouteWire(menu.target.kind === 'wire' ? menu.target.wire.id : undefined),
            )}
          >
            <RefreshCw size={14} /> <span>この配線を自動再レイアウト</span>
          </button>
          <div className="context-sep" />
          <button className="context-item danger" onClick={act(() => onDelete(false))}>
            <Trash2 size={14} /> <span>配線を削除</span> <kbd>Del</kbd>
          </button>
        </>
      )}

      {menu.target.kind === 'canvas' && (
        <>
          <div className="context-header">キャンバス操作</div>
          <button className="context-item" onClick={act(onCopy)}>
            <Copy size={14} /> <span>コピー</span> <kbd>Ctrl+C</kbd>
          </button>
          <button className="context-item" onClick={act(onPaste)}>
            <Copy size={14} /> <span>ペースト</span> <kbd>Ctrl+V</kbd>
          </button>
          <div className="context-sep" />
          <button className="context-item" onClick={act(onAlignToGrid)}>
            <Grid size={14} /> <span>全素子をグリッド整列</span>
          </button>
          <button className="context-item" onClick={act(() => onRerouteWire())}>
            <RefreshCw size={14} /> <span>全配線を自動再レイアウト</span>
          </button>
          <button className="context-item" onClick={act(onFitView)}>
            <Maximize2 size={14} /> <span>全体を画面にフィット</span> <kbd>F</kbd>
          </button>
        </>
      )}
    </div>
  );
};
