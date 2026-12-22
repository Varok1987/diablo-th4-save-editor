import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type MouseEvent,
} from 'react';
import { AlertTriangle, ArrowUpDown, Move } from 'lucide-react';
import {
  FloatingItemTooltip,
  SocketPips,
  formatCompactGold,
} from '@/components/DiabloTooltip';
import { PkItemSprite } from '@/components/ItemSprite';
import { getItemGridSize } from '@/engine/catalog';
import {
  canPlaceInGrid,
  getItemFootprintInGrid,
  type ItemFootprint,
} from '@/engine/grid';
import { describeItem } from '@/engine/itemDisplay';
import { isEmptyPkItem } from '@/engine/pkitem';
import {
  ITEM_RARITY_META,
  type ContainerKind,
  type GameCatalogs,
  type ItemDisplayInfo,
  type PkItem,
  type SelectedItemRef,
} from '@/types';

export type GridContainerType = 'invList' | 'sigilList' | 'personalStash' | 'sharedStash';

export const TH4_ITEM_DRAG_MIME = 'application/x-th4-item';

const VALID_CONTAINERS: ReadonlySet<string> = new Set<ContainerKind>([
  'invBody',
  'invList',
  'spdList',
  'sigilList',
  'personalStash',
  'sharedStash',
  'weaponSwap',
]);

/** Safely parse a serialized `SelectedItemRef` from an HTML5 drag `DataTransfer`. */
export function parseDraggedItemRef(dataTransfer: DataTransfer | null): SelectedItemRef | null {
  if (!dataTransfer) return null;
  const raw = dataTransfer.getData(TH4_ITEM_DRAG_MIME);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const obj = parsed as Record<string, unknown>;
    if (
      typeof obj.container !== 'string' ||
      !VALID_CONTAINERS.has(obj.container) ||
      typeof obj.index !== 'number' ||
      !Number.isInteger(obj.index) ||
      obj.index < 0
    ) {
      return null;
    }
    const stashPage =
      typeof obj.stashPage === 'number' && Number.isInteger(obj.stashPage)
        ? obj.stashPage
        : undefined;
    return stashPage !== undefined
      ? { container: obj.container as ContainerKind, index: obj.index, stashPage }
      : { container: obj.container as ContainerKind, index: obj.index };
  } catch {
    return null;
  }
}

export interface ItemGridProps {
  title: string;
  container: GridContainerType;
  cols: number;
  rows: number;
  grid: readonly number[];
  items: readonly PkItem[];
  activeCount?: number;
  catalogs: GameCatalogs | null;
  selectedRef: SelectedItemRef | null;
  stashPage?: number;
  moveMode: boolean;
  onSelect: (ref: SelectedItemRef) => void;
  onMoveItem: (index: number, destCol: number, destRow: number) => void;
  onAutoSort?: () => void;
  draggingRef?: SelectedItemRef | null;
  draggingSize?: { w: number; h: number } | null;
  onDragStartItem?: (ref: SelectedItemRef) => void;
  onDragEndItem?: () => void;
  onDropItem?: (fromRef: SelectedItemRef, destCol: number, destRow: number) => void;
  equippedSetCounts?: ReadonlyMap<number, number>;
}

interface PlacedItemEntry {
  readonly listIndex: number;
  readonly itemId: number;
  readonly item: PkItem;
  readonly info: ItemDisplayInfo;
  readonly footprint: ItemFootprint;
}

interface UnplacedItemEntry {
  readonly listIndex: number;
  readonly item: PkItem;
  readonly info: ItemDisplayInfo;
}

interface HoverTooltipState {
  readonly item: PkItem;
  readonly rect: DOMRect;
}

export function ItemGrid({
  title,
  container,
  cols,
  rows,
  grid,
  items,
  activeCount,
  catalogs,
  selectedRef,
  stashPage,
  moveMode,
  onSelect,
  onMoveItem,
  onAutoSort,
  draggingRef = null,
  draggingSize = null,
  onDragStartItem,
  onDragEndItem,
  onDropItem,
  equippedSetCounts,
}: ItemGridProps) {
  const boardRef = useRef<HTMLDivElement>(null);
  const [hoverTooltip, setHoverTooltip] = useState<HoverTooltipState | null>(null);
  const [hoverCell, setHoverCell] = useState<{ col: number; row: number } | null>(null);
  const [dragHoverCell, setDragHoverCell] = useState<{ col: number; row: number } | null>(null);

  const count =
    activeCount !== undefined
      ? Math.min(Math.max(0, activeCount), items.length)
      : items.length;

  // Build placed item entries using TH4's exact 1-based itemId = listIndex + 1 footprints
  const { placedItems, unplacedItems, occupiedCellCount } = useMemo(() => {
    const placed: PlacedItemEntry[] = [];
    const unplaced: UnplacedItemEntry[] = [];
    let cellsUsed = 0;

    for (let i = 0; i < count; i++) {
      const item = items[i];
      if (!item || isEmptyPkItem(item)) continue;
      const itemId = i + 1;
      const info = describeItem(item, catalogs);
      const fp = getItemFootprintInGrid(grid, cols, rows, itemId);
      if (fp) {
        placed.push({ listIndex: i, itemId, item, info, footprint: fp });
        cellsUsed += fp.cellCount;
      } else {
        unplaced.push({ listIndex: i, item, info });
      }
    }

    return { placedItems: placed, unplacedItems: unplaced, occupiedCellCount: cellsUsed };
  }, [items, count, grid, cols, rows, catalogs]);

  // Determine whether moveMode actively targets an item inside THIS grid container
  const movingContext = useMemo(() => {
    if (!moveMode || !selectedRef) return null;
    if (selectedRef.container !== container) return null;
    if (container === 'sharedStash' && (selectedRef.stashPage ?? 0) !== (stashPage ?? 0)) {
      return null;
    }
    const idx = selectedRef.index;
    if (idx < 0 || idx >= count) return null;
    const item = items[idx];
    if (!item || isEmptyPkItem(item)) return null;

    const itemId = idx + 1;
    const fp = getItemFootprintInGrid(grid, cols, rows, itemId);
    const size = catalogs
      ? getItemGridSize(item, catalogs)
      : fp
        ? { w: fp.w, h: fp.h }
        : { w: 1, h: 1 };
    const info = describeItem(item, catalogs);

    return {
      listIndex: idx,
      itemId,
      item,
      info,
      w: Math.max(1, size.w),
      h: Math.max(1, size.h),
    };
  }, [moveMode, selectedRef, container, stashPage, count, items, grid, cols, rows, catalogs]);

  const isMoveActive = movingContext !== null;

  // Clear hover tooltip when move mode or drag activates, or on scroll
  useEffect(() => {
    if (isMoveActive) {
      setHoverTooltip(null);
    } else {
      setHoverCell(null);
    }
  }, [isMoveActive]);

  useEffect(() => {
    if (draggingRef) {
      setHoverTooltip(null);
    } else {
      setDragHoverCell(null);
    }
  }, [draggingRef]);

  useEffect(() => {
    if (!hoverTooltip) return;
    const dismiss = () => setHoverTooltip(null);
    window.addEventListener('scroll', dismiss, { passive: true, capture: true });
    return () => {
      window.removeEventListener('scroll', dismiss, { capture: true });
    };
  }, [hoverTooltip]);

  const isDraggingFromThisGrid =
    draggingRef !== null &&
    draggingRef.container === container &&
    (container !== 'sharedStash' || (draggingRef.stashPage ?? 0) === (stashPage ?? 0));

  const dragFootprintSize = useMemo(() => {
    if (draggingSize) {
      return { w: Math.max(1, draggingSize.w), h: Math.max(1, draggingSize.h) };
    }
    if (isDraggingFromThisGrid && draggingRef) {
      const fp = getItemFootprintInGrid(grid, cols, rows, draggingRef.index + 1);
      if (fp) return { w: fp.w, h: fp.h };
    }
    return { w: 1, h: 1 };
  }, [draggingSize, isDraggingFromThisGrid, draggingRef, grid, cols, rows]);

  const dragIgnoreItemId =
    isDraggingFromThisGrid && draggingRef ? draggingRef.index + 1 : undefined;

  const hoverPlacementValid = useMemo(() => {
    if (!movingContext || !hoverCell) return false;
    return canPlaceInGrid(
      grid,
      cols,
      rows,
      hoverCell.col,
      hoverCell.row,
      movingContext.w,
      movingContext.h,
      movingContext.itemId,
    );
  }, [movingContext, hoverCell, grid, cols, rows]);

  const dragPlacementValid = useMemo(() => {
    if (!dragHoverCell) return false;
    return canPlaceInGrid(
      grid,
      cols,
      rows,
      dragHoverCell.col,
      dragHoverCell.row,
      dragFootprintSize.w,
      dragFootprintSize.h,
      dragIgnoreItemId,
    );
  }, [dragHoverCell, grid, cols, rows, dragFootprintSize, dragIgnoreItemId]);

  const computeCellFromPointer = (clientX: number, clientY: number): { col: number; row: number } | null => {
    const el = boardRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const col = Math.max(0, Math.min(cols - 1, Math.floor(((clientX - rect.left) / rect.width) * cols)));
    const row = Math.max(0, Math.min(rows - 1, Math.floor(((clientY - rect.top) / rect.height) * rows)));
    return { col, row };
  };

  const makeItemRef = (listIndex: number): SelectedItemRef =>
    container === 'sharedStash'
      ? { container, index: listIndex, stashPage: stashPage ?? 0 }
      : { container, index: listIndex };

  const isItemSelected = (listIndex: number): boolean => {
    if (!selectedRef || selectedRef.container !== container) return false;
    if (selectedRef.index !== listIndex) return false;
    if (container === 'sharedStash') {
      return (selectedRef.stashPage ?? 0) === (stashPage ?? 0);
    }
    return true;
  };

  const handleTileEnter = (item: PkItem, e: MouseEvent<HTMLButtonElement>) => {
    if (isMoveActive || draggingRef) return;
    setHoverTooltip({ item, rect: e.currentTarget.getBoundingClientRect() });
  };

  const handleTileLeave = () => {
    setHoverTooltip(null);
  };

  const handleTileDragStart = (
    listIndex: number,
    itemName: string,
    e: DragEvent<HTMLButtonElement>,
  ) => {
    if (isMoveActive) {
      e.preventDefault();
      return;
    }
    const ref = makeItemRef(listIndex);
    setHoverTooltip(null);
    e.dataTransfer.setData(TH4_ITEM_DRAG_MIME, JSON.stringify(ref));
    e.dataTransfer.setData('text/plain', itemName);
    e.dataTransfer.effectAllowed = 'move';
    onDragStartItem?.(ref);
  };

  const handleTileDragEnd = () => {
    setDragHoverCell(null);
    onDragEndItem?.();
  };

  const handleBoardDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!onDropItem) return;
    const hasPayload =
      draggingRef !== null || e.dataTransfer.types.includes(TH4_ITEM_DRAG_MIME);
    if (!hasPayload) return;

    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const cell = computeCellFromPointer(e.clientX, e.clientY);
    if (cell) {
      setDragHoverCell((prev) =>
        prev && prev.col === cell.col && prev.row === cell.row ? prev : cell,
      );
    }
  };

  const handleBoardDragLeave = (e: DragEvent<HTMLDivElement>) => {
    const nextTarget = e.relatedTarget as Node | null;
    if (nextTarget && e.currentTarget.contains(nextTarget)) {
      return;
    }
    setDragHoverCell(null);
  };

  const handleBoardDrop = (e: DragEvent<HTMLDivElement>) => {
    if (!onDropItem) return;
    const fromRef = draggingRef ?? parseDraggedItemRef(e.dataTransfer);
    if (!fromRef) return;

    e.preventDefault();
    const cell = computeCellFromPointer(e.clientX, e.clientY) ?? dragHoverCell;
    setDragHoverCell(null);
    if (cell) {
      onDropItem(fromRef, cell.col, cell.row);
    }
    onDragEndItem?.();
  };

  const handleCellClick = (col: number, row: number) => {
    if (!movingContext) return;
    if (
      canPlaceInGrid(
        grid,
        cols,
        rows,
        col,
        row,
        movingContext.w,
        movingContext.h,
        movingContext.itemId,
      )
    ) {
      setHoverCell(null);
      onMoveItem(movingContext.listIndex, col, row);
    }
  };

  const totalCells = cols * rows;
  const totalItems = placedItems.length + unplacedItems.length;

  // Unified preview overlay for either active HTML5 drag-over or click-to-move targeting
  const activePreview = dragHoverCell
    ? {
        col: dragHoverCell.col,
        row: dragHoverCell.row,
        w: Math.min(dragFootprintSize.w, cols - dragHoverCell.col),
        h: Math.min(dragFootprintSize.h, rows - dragHoverCell.row),
        valid: dragPlacementValid,
      }
    : movingContext && hoverCell
      ? {
          col: hoverCell.col,
          row: hoverCell.row,
          w: Math.min(movingContext.w, cols - hoverCell.col),
          h: Math.min(movingContext.h, rows - hoverCell.row),
          valid: hoverPlacementValid,
        }
      : null;

  return (
    <div className="flex flex-col gap-2.5">
      {/* Compact Grid Info Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="font-display font-semibold tracking-wider text-gold-bright uppercase">
            {title}
          </span>
          <span className="font-mono text-[11px] text-rune">
            {cols}×{rows}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-ash">
          <span>
            {totalItems} {totalItems === 1 ? 'item' : 'items'}
          </span>
          <span className="text-rune">·</span>
          <span className="inline-flex items-center gap-1.5">
            <span>
              {occupiedCellCount}/{totalCells} cells
            </span>
            <span
              className="hidden h-1.5 w-12 overflow-hidden rounded-full border border-gold-dim/30 bg-obsidian sm:inline-block"
              title={`${Math.round((occupiedCellCount / Math.max(1, totalCells)) * 100)}% full`}
              aria-hidden="true"
            >
              <span
                className={`block h-full transition-all duration-150 ${
                  occupiedCellCount / Math.max(1, totalCells) >= 0.85
                    ? 'bg-crimson-bright'
                    : 'bg-gradient-to-r from-gold-dim to-gold-bright'
                }`}
                style={{
                  width: `${Math.min(100, (occupiedCellCount / Math.max(1, totalCells)) * 100)}%`,
                }}
              />
            </span>
          </span>
          {onAutoSort && (
            <button
              type="button"
              disabled={totalItems === 0}
              onClick={onAutoSort}
              title={`Auto-sort ${title} (packs largest items tightly)`}
              className="btn-stone ml-1 rounded px-2 py-0.5 font-sans text-[10px] uppercase"
            >
              <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
              Auto-Sort
            </button>
          )}
        </div>
      </div>

      {/* Move Mode Guidance Banner */}
      {movingContext && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-emerald-400/50 bg-emerald-950/35 px-3 py-1.5 text-xs text-emerald-200">
          <span className="inline-flex items-center gap-1.5">
            <Move className="h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
            <span>
              Moving{' '}
              <strong className="font-display text-gold-bright">{movingContext.info.name}</strong>{' '}
              <span className="font-mono text-[11px] text-emerald-300/90">
                ({movingContext.w}×{movingContext.h})
              </span>
              — click any valid green cell
            </span>
          </span>
          {hoverCell && (
            <span
              className={`font-mono text-[11px] font-semibold ${
                hoverPlacementValid ? 'text-emerald-300' : 'text-crimson-bright'
              }`}
            >
              ({hoverCell.col}, {hoverCell.row}) · {hoverPlacementValid ? 'Valid' : 'Blocked'}
            </span>
          )}
        </div>
      )}

      {/* Exact cols × rows 2D Grid Board */}
      <div className="stone-inset overflow-hidden rounded-md p-1.5">
        <div
          ref={boardRef}
          className="relative mx-auto w-full select-none"
          style={{
            maxWidth: `${cols * 46}px`,
            aspectRatio: `${cols} / ${rows}`,
          }}
          onMouseLeave={() => {
            setHoverCell(null);
            setHoverTooltip(null);
          }}
          onDragOver={handleBoardDragOver}
          onDragLeave={handleBoardDragLeave}
          onDrop={handleBoardDrop}
        >
          {/* Layer 1: Exact cols × rows background .inv-slot cells */}
          <div
            className="grid h-full w-full"
            style={{
              gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
              gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
            }}
          >
            {Array.from({ length: totalCells }, (_, cellIdx) => {
              const row = Math.floor(cellIdx / cols);
              const col = cellIdx % cols;

              // Check if cell falls within hovered move or drag footprint
              const inTargetFootprint =
                activePreview !== null &&
                col >= activePreview.col &&
                col < activePreview.col + activePreview.w &&
                row >= activePreview.row &&
                row < activePreview.row + activePreview.h;

              return (
                <div
                  key={cellIdx}
                  onMouseEnter={isMoveActive ? () => setHoverCell({ col, row }) : undefined}
                  onClick={isMoveActive ? () => handleCellClick(col, row) : undefined}
                  className={`inv-slot relative ${
                    isMoveActive
                      ? hoverCell?.col === col && hoverCell?.row === row && !hoverPlacementValid
                        ? 'cursor-not-allowed'
                        : 'cursor-crosshair'
                      : ''
                  }`}
                  style={
                    inTargetFootprint
                      ? {
                          background: activePreview.valid
                            ? 'rgba(16, 185, 129, 0.22)'
                            : 'rgba(217, 56, 58, 0.26)',
                          borderColor: activePreview.valid
                            ? 'rgba(52, 211, 153, 0.7)'
                            : 'rgba(217, 56, 58, 0.78)',
                        }
                      : undefined
                  }
                />
              );
            })}
          </div>

          {/* Layer 2: Overlaid Item Tiles positioned at exact getItemFootprintInGrid bounds */}
          <div className="pointer-events-none absolute inset-0">
            {placedItems.map(({ listIndex, item, info, footprint }) => {
              const rarityMeta = ITEM_RARITY_META[info.rarity];
              const accentHex = info.isGold ? '#f5d04c' : rarityMeta.hex;
              const selected = isItemSelected(listIndex);
              const isMovingThisItem =
                movingContext !== null && movingContext.listIndex === listIndex;
              const isBeingDragged =
                isDraggingFromThisGrid && draggingRef?.index === listIndex;
              const isGhost = isMovingThisItem || isBeingDragged;
              const isTiny = footprint.w === 1 && footprint.h === 1;
              const isTall = footprint.h >= 3;
              const isUnidentified = !info.identified && !info.isGold && !info.isGem;

              const wrapperStyle: CSSProperties = {
                position: 'absolute',
                left: `${(footprint.col / cols) * 100}%`,
                top: `${(footprint.row / rows) * 100}%`,
                width: `${(footprint.w / cols) * 100}%`,
                height: `${(footprint.h / rows) * 100}%`,
                padding: '2px',
              };

              const tileStyle: CSSProperties = {
                borderColor: selected ? '#e0bd6f' : `${accentHex}aa`,
                background: info.isGold
                  ? 'linear-gradient(180deg, rgba(245, 208, 76, 0.24) 0%, rgba(44, 32, 10, 0.94) 100%)'
                  : `linear-gradient(180deg, ${accentHex}26 0%, rgba(16, 13, 21, 0.94) 100%)`,
                boxShadow: selected
                  ? '0 0 0 2px #e0bd6f, 0 0 16px rgba(224, 189, 111, 0.5), inset 0 1px 0 rgba(255, 240, 200, 0.35)'
                  : `inset 0 1px 0 rgba(255, 255, 255, 0.12), inset 0 -1px 0 rgba(0, 0, 0, 0.8), 0 1px 4px rgba(0, 0, 0, 0.65)`,
                opacity: isGhost ? 0.48 : 1,
                borderStyle: isGhost ? 'dashed' : 'solid',
              };

              const textFallback = (
                <div
                  className={`flex h-full w-full flex-col items-center justify-between overflow-hidden ${
                    isTiny ? 'px-0.5 py-0.5' : 'px-1 py-1'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-0.5 leading-none">
                    <span
                      className={`truncate font-mono font-bold tracking-tight uppercase ${
                        isTiny ? 'text-[8px]' : 'text-[9px]'
                      }`}
                      style={{ color: accentHex }}
                    >
                      {info.shortCode}
                    </span>
                  </div>

                  {!info.isGold && (
                    <div className="my-auto flex w-full flex-col items-center justify-center overflow-hidden">
                      <span
                        className={`w-full font-display font-semibold leading-[1.12] ${
                          isTiny
                            ? 'truncate text-[8px]'
                            : isTall
                              ? 'line-clamp-3 text-[10px]'
                              : 'line-clamp-2 text-[9px]'
                        }`}
                        style={{ color: accentHex }}
                      >
                        {info.name}
                      </span>
                      {isTall && footprint.w >= 2 && info.baseName !== info.name && (
                        <span className="mt-0.5 w-full truncate font-sans text-[8px] text-ash/80">
                          {info.baseName}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );

              return (
                <div
                  key={`${listIndex}-${footprint.col}-${footprint.row}`}
                  style={wrapperStyle}
                  className={selected ? 'z-20' : 'z-10'}
                >
                  <button
                    type="button"
                    disabled={isMoveActive}
                    draggable={!isMoveActive}
                    onClick={() => onSelect(makeItemRef(listIndex))}
                    onMouseEnter={(e) => handleTileEnter(item, e)}
                    onMouseLeave={handleTileLeave}
                    onDragStart={(e) => handleTileDragStart(listIndex, info.name, e)}
                    onDragEnd={handleTileDragEnd}
                    style={tileStyle}
                    aria-label={`${info.name} (${rarityMeta.label}, ${footprint.w}x${footprint.h} at col ${footprint.col} row ${footprint.row})`}
                    aria-pressed={selected}
                    className={`relative flex h-full w-full items-center justify-center overflow-hidden rounded-[2px] border text-center transition-[filter,transform,box-shadow] duration-120 focus:outline-none focus-visible:ring-2 focus-visible:ring-gold-bright ${
                      rarityMeta.bgClass
                    } ${rarityMeta.borderClass} ${
                      info.totalSockets > 0 && !isTiny ? 'px-0.5 pt-0.5 pb-3' : ''
                    } ${
                      isMoveActive
                        ? 'pointer-events-none'
                        : 'pointer-events-auto cursor-grab hover:brightness-120 active:cursor-grabbing'
                    }`}
                  >
                    {/* Subtle Top Rarity Shimmer Rim */}
                    <span
                      className="pointer-events-none absolute inset-x-0 top-0 h-[2px] opacity-85"
                      style={{
                        background: `linear-gradient(90deg, transparent, ${accentHex}, transparent)`,
                      }}
                      aria-hidden="true"
                    />

                    {/* Authentic Diablo Pixel Artwork (falls back cleanly to shortCode/name) */}
                    <PkItemSprite
                      item={item}
                      catalogs={catalogs}
                      crispShadow
                      className="h-full w-full p-0.5"
                      fallback={textFallback}
                    />

                    {/* Subtle Unidentified Corner Badge */}
                    {isUnidentified && (
                      <span
                        className="pointer-events-none absolute top-0.5 right-0.5 z-10 rounded-xs bg-crimson/90 px-0.5 font-mono text-[7px] font-bold leading-tight text-white shadow"
                        title="Unidentified"
                      >
                        ?
                      </span>
                    )}

                    {/* Compact Gold Stack Amount Pill (bottom-right, Gold piles only) */}
                    {info.isGold && (
                      <span className="pointer-events-none absolute right-0.5 bottom-0.5 z-10 rounded-xs border border-gold/45 bg-obsidian/88 px-1 py-0.5 font-mono text-[8px] font-bold leading-none text-rarity-rare shadow">
                        {formatCompactGold(item.ivalue)}
                      </span>
                    )}

                    {/* Compact Socket Pips Overlay (bottom edge, socketed items only) */}
                    {info.totalSockets > 0 && (
                      <div className="pointer-events-none absolute inset-x-0 bottom-0.5 z-10 flex items-center justify-center">
                        <span className="inline-flex items-center rounded-full bg-obsidian/80 px-1 py-0.5 shadow">
                          <SocketPips
                            item={item}
                            totalSockets={info.totalSockets}
                            compact
                          />
                        </span>
                      </div>
                    )}
                  </button>
                </div>
              );
            })}
          </div>

          {/* Layer 3: Unified Crisp Move / Drag-Target Footprint Outline */}
          {activePreview && (
            <div
              className={`pointer-events-none absolute z-30 rounded-[3px] border-2 transition-all duration-75 ${
                activePreview.valid
                  ? 'border-emerald-400 bg-emerald-400/18 shadow-[0_0_16px_rgba(52,211,153,0.45)]'
                  : 'border-crimson-bright bg-crimson-bright/22 shadow-[0_0_16px_rgba(217,56,58,0.5)]'
              }`}
              style={{
                left: `${(activePreview.col / cols) * 100}%`,
                top: `${(activePreview.row / rows) * 100}%`,
                width: `${(activePreview.w / cols) * 100}%`,
                height: `${(activePreview.h / rows) * 100}%`,
              }}
            />
          )}
        </div>
      </div>

      {/* Fallback strip for any active items missing grid anchor cells */}
      {unplacedItems.length > 0 && (
        <div className="rounded border border-gold/45 bg-gold/10 px-3 py-2 text-xs">
          <div className="mb-1.5 flex items-center gap-1.5 font-display text-[11px] font-semibold text-gold-bright">
            <AlertTriangle className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
            Unanchored Items ({unplacedItems.length}) — repaired automatically on export
          </div>
          <div className="flex flex-wrap gap-1.5">
            {unplacedItems.map(({ listIndex, item, info }) => {
              const meta = ITEM_RARITY_META[info.rarity];
              const selected = isItemSelected(listIndex);
              return (
                <button
                  key={listIndex}
                  type="button"
                  onClick={() => onSelect(makeItemRef(listIndex))}
                  onMouseEnter={(e) => handleTileEnter(item, e)}
                  onMouseLeave={handleTileLeave}
                  className={`rounded border px-2 py-0.5 text-[11px] transition-colors ${
                    selected
                      ? 'border-gold-bright bg-gold/20 text-gold-bright ring-1 ring-gold-bright'
                      : `${meta.borderClass} ${meta.bgClass} ${meta.textClass} hover:brightness-115`
                  }`}
                >
                  {info.shortCode}: {info.name}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Viewport-Safe Hover Diablo Tooltip */}
      <FloatingItemTooltip
        item={hoverTooltip?.item ?? null}
        catalogs={catalogs}
        anchorRect={hoverTooltip?.rect ?? null}
        equippedSetCounts={equippedSetCounts}
      />
    </div>
  );
}
