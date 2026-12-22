import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type DragEvent,
  type FormEvent,
  type MouseEvent,
} from 'react';
import {
  Archive,
  Backpack,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Coins,
  Eye,
  Hammer,
  Lock,
  Minus,
  Move,
  Plus,
  Sparkles,
  Unlock,
  X,
} from 'lucide-react';
import {
  FloatingItemTooltip,
  SocketPips,
  formatCompactGold,
} from '@/components/DiabloTooltip';
import {
  ItemGrid,
  TH4_ITEM_DRAG_MIME,
  type GridContainerType,
} from '@/components/ItemGrid';
import { PkItemSprite } from '@/components/ItemSprite';
import { Paperdoll } from '@/components/Paperdoll';
import { getItemGridSize } from '@/engine/catalog';
import { GRID_SPECS, getItemFootprintInGrid } from '@/engine/grid';
import { SPDLIST_COUNT } from '@/engine/hero';
import { describeItem } from '@/engine/itemDisplay';
import { createEmptyPkItem, isEmptyPkItem } from '@/engine/pkitem';
import { getItemAtRef, type SaveMaintenanceStats } from '@/engine/savefile';
import {
  PERSONAL_STASH_CELLS,
  SHARED_STASH_CELLS,
  SHARED_STASH_PAGE_COUNT,
} from '@/engine/stash';
import {
  ITEM_RARITY_META,
  type GameCatalogs,
  type LoadedSave,
  type PkItem,
  type SelectedItemRef,
} from '@/types';

export interface InventoryViewProps {
  mode: 'inventory' | 'stash';
  save: LoadedSave;
  catalogs: GameCatalogs | null;
  selectedRef: SelectedItemRef | null;
  onSelect: (ref: SelectedItemRef | null) => void;
  onMoveItem: (
    container: 'invList' | 'sigilList' | 'personalStash' | 'sharedStash',
    index: number,
    destCol: number,
    destRow: number,
    stashPage?: number,
  ) => void;
  activeStashPage: number;
  onActiveStashPageChange: (page: number) => void;
  onUnlockedStashTabsChange: (tabs: number) => void;
  onAutoSort?: (
    container: 'invList' | 'sigilList' | 'personalStash' | 'sharedStash',
    stashPage?: number,
  ) => void;
  onDropItemToGrid?: (
    fromRef: SelectedItemRef,
    destContainer: 'invList' | 'sigilList' | 'personalStash' | 'sharedStash',
    destCol: number,
    destRow: number,
    destStashPage?: number,
  ) => void;
  onDropItemToBodySlot?: (fromRef: SelectedItemRef, slotIndex: number) => void;
  equippedSetCounts?: ReadonlyMap<number, number>;
  maintenanceStats?: SaveMaintenanceStats;
  onIdentifyAll?: () => void;
  onRepairAll?: () => void;
}

type BagSubTab = 'invList' | 'sigilList';

const EMPTY_ITEM = createEmptyPkItem();
const EMPTY_PERSONAL_GRID: readonly number[] = new Array<number>(PERSONAL_STASH_CELLS).fill(0);
const EMPTY_SHARED_GRID: readonly number[] = new Array<number>(SHARED_STASH_CELLS).fill(0);
const EMPTY_ITEMS: readonly PkItem[] = [];

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

interface BeltHoverState {
  readonly item: PkItem;
  readonly rect: DOMRect;
}

export function InventoryView({
  mode,
  save,
  catalogs,
  selectedRef,
  onSelect,
  onMoveItem,
  activeStashPage,
  onActiveStashPageChange,
  onUnlockedStashTabsChange,
  onAutoSort,
  onDropItemToGrid,
  onDropItemToBodySlot,
  equippedSetCounts,
  maintenanceStats,
  onIdentifyAll,
  onRepairAll,
}: InventoryViewProps) {
  const [bagTab, setBagTab] = useState<BagSubTab>('invList');
  const [moveMode, setMoveMode] = useState(false);
  const [beltHover, setBeltHover] = useState<BeltHoverState | null>(null);
  const [draggingRef, setDraggingRef] = useState<SelectedItemRef | null>(null);

  const safeStashPage = clampInt(activeStashPage, 0, SHARED_STASH_PAGE_COUNT - 1);
  const unlockedTabs = clampInt(
    save.additionalHeroData?.unlockedStashTabs ?? 1,
    1,
    SHARED_STASH_PAGE_COUNT,
  );

  const [pageDraft, setPageDraft] = useState<string>(String(safeStashPage + 1));
  const [tabsDraft, setTabsDraft] = useState<string>(String(unlockedTabs));

  useEffect(() => {
    setPageDraft(String(safeStashPage + 1));
  }, [safeStashPage]);

  useEffect(() => {
    setTabsDraft(String(unlockedTabs));
  }, [unlockedTabs]);

  // Follow selection automatically between Backpack and Sigil Bag when selectedRef switches container
  useEffect(() => {
    if (selectedRef?.container === 'invList') {
      setBagTab('invList');
    } else if (selectedRef?.container === 'sigilList') {
      setBagTab('sigilList');
    }
  }, [selectedRef?.container]);

  // Exit move mode & clear drag state when switching views, tabs, or stash pages
  useEffect(() => {
    setMoveMode(false);
    setDraggingRef(null);
  }, [mode, bagTab, safeStashPage]);

  // Dismiss belt tooltip when dragging begins
  useEffect(() => {
    if (draggingRef) {
      setBeltHover(null);
    }
  }, [draggingRef]);

  // Resolve active dragged item's w×h footprint for live green/crimson grid drop previews
  const draggingSize = useMemo(() => {
    if (!draggingRef) return null;
    const draggedItem = getItemAtRef(save, draggingRef);
    if (!draggedItem || isEmptyPkItem(draggedItem)) return null;
    if (catalogs) {
      return getItemGridSize(draggedItem, catalogs);
    }
    if (draggingRef.container === 'invList') {
      const fp = getItemFootprintInGrid(
        save.hero.invGrid,
        GRID_SPECS.inv.cols,
        GRID_SPECS.inv.rows,
        draggingRef.index + 1,
      );
      if (fp) return { w: fp.w, h: fp.h };
    } else if (draggingRef.container === 'sigilList') {
      const fp = getItemFootprintInGrid(
        save.hero.sigilGrid,
        GRID_SPECS.sigil.cols,
        GRID_SPECS.sigil.rows,
        draggingRef.index + 1,
      );
      if (fp) return { w: fp.w, h: fp.h };
    } else if (draggingRef.container === 'personalStash' && save.personalStash) {
      const fp = getItemFootprintInGrid(
        save.personalStash.grid,
        GRID_SPECS.personalStash.cols,
        GRID_SPECS.personalStash.rows,
        draggingRef.index + 1,
      );
      if (fp) return { w: fp.w, h: fp.h };
    } else if (draggingRef.container === 'sharedStash' && save.sharedStash) {
      const page = save.sharedStash.pages[draggingRef.stashPage ?? 0];
      if (page) {
        const fp = getItemFootprintInGrid(
          page.grid,
          GRID_SPECS.sharedStashPage.cols,
          GRID_SPECS.sharedStashPage.rows,
          draggingRef.index + 1,
        );
        if (fp) return { w: fp.w, h: fp.h };
      }
    }
    return { w: 1, h: 1 };
  }, [draggingRef, save, catalogs]);

  const handleDropToGrid = (
    fromRef: SelectedItemRef,
    destContainer: GridContainerType,
    destCol: number,
    destRow: number,
    destStashPage?: number,
  ) => {
    setDraggingRef(null);
    setMoveMode(false);
    if (onDropItemToGrid) {
      onDropItemToGrid(fromRef, destContainer, destCol, destRow, destStashPage);
      return;
    }
    // Graceful same-grid fallback when only onMoveItem is provided
    const sameGrid =
      fromRef.container === destContainer &&
      (destContainer !== 'sharedStash' ||
        (fromRef.stashPage ?? 0) === (destStashPage ?? 0));
    if (sameGrid) {
      onMoveItem(destContainer, fromRef.index, destCol, destRow, destStashPage);
    }
  };

  useEffect(() => {
    if (!selectedRef) {
      setMoveMode(false);
      return;
    }
    const isGridContainer =
      selectedRef.container === 'invList' ||
      selectedRef.container === 'sigilList' ||
      selectedRef.container === 'personalStash' ||
      selectedRef.container === 'sharedStash';
    if (!isGridContainer) {
      setMoveMode(false);
    }
  }, [selectedRef]);

  // Escape cancels move mode
  useEffect(() => {
    if (!moveMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMoveMode(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [moveMode]);

  // Dismiss belt tooltip on scroll
  useEffect(() => {
    if (!beltHover) return;
    const dismiss = () => setBeltHover(null);
    window.addEventListener('scroll', dismiss, { passive: true, capture: true });
    return () => {
      window.removeEventListener('scroll', dismiss, { capture: true });
    };
  }, [beltHover]);

  // Precompute all populated Shared Stash pages (`0..99`) with item counts
  const { populatedPages, totalSharedItems } = useMemo(() => {
    const pages = save.sharedStash?.pages ?? [];
    const populated: Array<{ pageIndex: number; count: number }> = [];
    let total = 0;

    for (let p = 0; p < pages.length; p++) {
      const page = pages[p];
      if (!page) continue;
      let nonEmpty = 0;
      for (let i = 0; i < page.items.length; i++) {
        const it = page.items[i];
        if (it && !isEmptyPkItem(it)) {
          nonEmpty++;
        }
      }
      if (nonEmpty > 0) {
        populated.push({ pageIndex: p, count: nonEmpty });
        total += nonEmpty;
      }
    }

    return { populatedPages: populated, totalSharedItems: total };
  }, [save.sharedStash]);

  const beltFilledCount = useMemo(() => {
    let count = 0;
    for (let i = 0; i < SPDLIST_COUNT; i++) {
      const item = save.hero.spdList[i];
      if (item && !isEmptyPkItem(item)) count++;
    }
    return count;
  }, [save.hero.spdList]);

  const isSelectedInGrid = (container: GridContainerType, stashPage?: number): boolean => {
    if (!selectedRef || selectedRef.container !== container) return false;
    if (container === 'sharedStash') {
      return (selectedRef.stashPage ?? 0) === (stashPage ?? 0);
    }
    return true;
  };

  const handleMoveInContainer = (
    container: GridContainerType,
    index: number,
    destCol: number,
    destRow: number,
    stashPage?: number,
  ) => {
    onMoveItem(container, index, destCol, destRow, stashPage);
    setMoveMode(false);
  };

  const renderMoveToggle = (container: GridContainerType, stashPage?: number) => {
    const canMove = isSelectedInGrid(container, stashPage);
    const activeHere = moveMode && canMove;

    return (
      <button
        type="button"
        disabled={!canMove}
        onClick={() => setMoveMode((prev) => !prev)}
        title={
          canMove
            ? activeHere
              ? 'Cancel item relocation (Esc)'
              : 'Relocate the currently selected item in this grid'
            : 'Select an item in this grid first to move it'
        }
        className={`rounded px-2.5 py-1 text-[11px] uppercase ${
          activeHere
            ? 'btn-gold ring-1 ring-emerald-400/70'
            : 'btn-stone'
        }`}
      >
        {activeHere ? (
          <>
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            Cancel Move
          </>
        ) : (
          <>
            <Move className="h-3.5 w-3.5" aria-hidden="true" />
            Move Selected
          </>
        )}
      </button>
    );
  };

  // ============================================================================
  // MODE 1: EQUIPMENT PAPERDOLL + BACKPACK / SIGIL BAG + 8-SLOT BELT
  // ============================================================================
  if (mode === 'inventory') {
    const activeBagContainer: BagSubTab = bagTab;
    const isBackpack = activeBagContainer === 'invList';

    return (
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(320px,364px)_minmax(0,1fr)]">
        {/* Left Column: 17-Slot Equipment Paperdoll + Weapon Swap */}
        <Paperdoll
          hero={save.hero}
          weaponSwap={save.weaponSwap}
          catalogs={catalogs}
          selectedRef={selectedRef}
          onSelect={onSelect}
          draggingRef={draggingRef}
          onDragStartItem={setDraggingRef}
          onDragEndItem={() => setDraggingRef(null)}
          onDropToBodySlot={onDropItemToBodySlot}
        />

        {/* Right Column: Tabbed Backpack / Sigil Bag + 8-Slot Belt */}
        <div className="flex min-w-0 flex-col gap-5">
          {/* Tabbed Backpack (10×7) & Sigil Bag (10×7) Panel */}
          <section className="stone-panel rounded-md p-4">
            <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2.5 border-b border-gold-dim/35 pb-3">
              {/* Sub-tab Switcher */}
              <div
                className="stone-inset inline-flex rounded p-0.5"
                role="tablist"
                aria-label="Inventory Bags"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isBackpack}
                  onClick={() => setBagTab('invList')}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-[3px] px-3 py-1.5 font-display text-xs font-semibold tracking-wider uppercase transition-colors ${
                    isBackpack
                      ? 'bg-stone-elevated text-gold-bright shadow-[inset_0_0_0_1px_rgba(201,162,75,0.5)]'
                      : 'text-ash hover:text-parchment'
                  }`}
                >
                  <Backpack className="h-3.5 w-3.5" aria-hidden="true" />
                  Backpack
                  <span className="rounded bg-obsidian/80 px-1.5 py-0.5 font-mono text-[10px] text-gold">
                    {save.hero.numInv}
                  </span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={!isBackpack}
                  onClick={() => setBagTab('sigilList')}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-[3px] px-3 py-1.5 font-display text-xs font-semibold tracking-wider uppercase transition-colors ${
                    !isBackpack
                      ? 'bg-stone-elevated text-gold-bright shadow-[inset_0_0_0_1px_rgba(201,162,75,0.5)]'
                      : 'text-ash hover:text-parchment'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5 text-rarity-sigil" aria-hidden="true" />
                  Sigil Bag
                  <span className="rounded bg-obsidian/80 px-1.5 py-0.5 font-mono text-[10px] text-rarity-sigil">
                    {save.hero.numSigils}
                  </span>
                </button>
              </div>

              {/* Right Controls: Hero Gold Pill + Move Toggle */}
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="stone-inset inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-mono text-xs text-rarity-rare"
                  title="Total gold across Backpack and Belt piles"
                >
                  <Coins className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
                  {save.hero.gold.toLocaleString('en-US')}
                </span>
                {renderMoveToggle(activeBagContainer)}
              </div>
            </div>

            {isBackpack ? (
              <ItemGrid
                title="Main Backpack"
                container="invList"
                cols={GRID_SPECS.inv.cols}
                rows={GRID_SPECS.inv.rows}
                grid={save.hero.invGrid}
                items={save.hero.invList}
                activeCount={save.hero.numInv}
                catalogs={catalogs}
                selectedRef={selectedRef}
                moveMode={moveMode}
                onSelect={onSelect}
                onMoveItem={(idx, col, row) =>
                  handleMoveInContainer('invList', idx, col, row)
                }
                onAutoSort={onAutoSort ? () => onAutoSort('invList') : undefined}
                draggingRef={draggingRef}
                draggingSize={draggingSize}
                onDragStartItem={setDraggingRef}
                onDragEndItem={() => setDraggingRef(null)}
                onDropItem={(fromRef, col, row) =>
                  handleDropToGrid(fromRef, 'invList', col, row)
                }
                equippedSetCounts={equippedSetCounts}
              />
            ) : (
              <ItemGrid
                title="Sigil Bag"
                container="sigilList"
                cols={GRID_SPECS.sigil.cols}
                rows={GRID_SPECS.sigil.rows}
                grid={save.hero.sigilGrid}
                items={save.hero.sigilList}
                activeCount={save.hero.numSigils}
                catalogs={catalogs}
                selectedRef={selectedRef}
                moveMode={moveMode}
                onSelect={onSelect}
                onMoveItem={(idx, col, row) =>
                  handleMoveInContainer('sigilList', idx, col, row)
                }
                onAutoSort={onAutoSort ? () => onAutoSort('sigilList') : undefined}
                draggingRef={draggingRef}
                draggingSize={draggingSize}
                onDragStartItem={setDraggingRef}
                onDragEndItem={() => setDraggingRef(null)}
                onDropItem={(fromRef, col, row) =>
                  handleDropToGrid(fromRef, 'sigilList', col, row)
                }
                equippedSetCounts={equippedSetCounts}
              />
            )}
          </section>

          {/* Compact Armory Quick Maintenance Strip */}
          {maintenanceStats && (onIdentifyAll || onRepairAll) && (
            <section className="stone-panel flex flex-wrap items-center justify-between gap-2.5 rounded-md px-4 py-2.5">
              <div className="flex items-center gap-2 text-xs">
                <Sparkles className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
                <span className="font-display text-[11px] font-semibold tracking-wider text-gold-bright uppercase">
                  Armory Maintenance
                </span>
                <span className="hidden font-mono text-[10px] text-ash sm:inline">
                  ({maintenanceStats.totalItems} items across save)
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {onIdentifyAll && (
                  <button
                    type="button"
                    disabled={maintenanceStats.unidentifiedCount === 0}
                    onClick={onIdentifyAll}
                    className={`${
                      maintenanceStats.unidentifiedCount > 0 ? 'btn-gold' : 'btn-stone'
                    } rounded px-2.5 py-1 text-[11px] uppercase`}
                    title="Identify every unidentified item across Gear, Bags & Stashes"
                  >
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    Identify All
                    <span className="rounded bg-obsidian/65 px-1.5 py-0.25 font-mono text-[10px]">
                      {maintenanceStats.unidentifiedCount}
                    </span>
                  </button>
                )}

                {onRepairAll && (() => {
                  const repairableTotal =
                    maintenanceStats.damagedCount + maintenanceStats.depletedChargesCount;
                  return (
                    <button
                      type="button"
                      disabled={repairableTotal === 0}
                      onClick={onRepairAll}
                      className={`${
                        repairableTotal > 0 ? 'btn-gold' : 'btn-stone'
                      } rounded px-2.5 py-1 text-[11px] uppercase`}
                      title="Repair all damaged durability & refill all staff/item charges across the entire save"
                    >
                      <Hammer className="h-3.5 w-3.5" aria-hidden="true" />
                      Repair &amp; Recharge
                      <span className="rounded bg-obsidian/65 px-1.5 py-0.25 font-mono text-[10px]">
                        {repairableTotal}
                      </span>
                    </button>
                  );
                })()}
              </div>
            </section>
          )}

          {/* 8-Slot Belt Quick-Slots Strip (spdList) */}
          <section className="stone-panel rounded-md p-4">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-gold-dim/35 pb-2">
              <div>
                <h3 className="font-display text-sm font-semibold tracking-wider text-gold-bright uppercase">
                  Belt Quick-Slots
                </h3>
                <p className="text-[11px] text-ash">
                  8 consumable / belt slots (<code className="font-mono text-gold-dim">spdList</code>)
                </p>
              </div>
              <span className="stone-inset rounded px-2 py-0.5 font-mono text-[11px] text-gold">
                {beltFilledCount} / {SPDLIST_COUNT}
              </span>
            </div>

            <div className="stone-inset rounded-md p-2">
              <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-8">
                {Array.from({ length: SPDLIST_COUNT }, (_, slotIdx) => {
                  const item = save.hero.spdList[slotIdx] ?? EMPTY_ITEM;
                  const info = describeItem(item, catalogs);
                  const occupied = !info.isEmpty;
                  const rarityMeta = ITEM_RARITY_META[info.rarity];
                  const accentHex = info.isGold ? '#f5d04c' : rarityMeta.hex;
                  const selected =
                    selectedRef?.container === 'spdList' && selectedRef.index === slotIdx;

                  const isBeingDragged =
                    draggingRef?.container === 'spdList' && draggingRef.index === slotIdx;

                  const tileStyle: CSSProperties = {
                    ...(occupied
                      ? {
                          borderColor: selected ? '#e0bd6f' : `${accentHex}99`,
                          background: info.isGold
                            ? 'linear-gradient(180deg, rgba(245, 208, 76, 0.24) 0%, rgba(44, 32, 10, 0.94) 100%)'
                            : `linear-gradient(180deg, ${accentHex}24 0%, rgba(15, 13, 20, 0.94) 100%)`,
                          boxShadow: selected
                            ? '0 0 0 2px #e0bd6f, 0 0 14px rgba(224, 189, 111, 0.45)'
                            : `inset 0 0 10px ${accentHex}18`,
                        }
                      : selected
                        ? {
                            borderColor: '#e0bd6f',
                            boxShadow: '0 0 0 2px #e0bd6f, 0 0 14px rgba(224, 189, 111, 0.4)',
                          }
                        : {}),
                    ...(isBeingDragged ? { opacity: 0.48, borderStyle: 'dashed' } : {}),
                  };

                  const handleBeltEnter = (e: MouseEvent<HTMLButtonElement>) => {
                    if (!occupied || draggingRef) {
                      setBeltHover(null);
                      return;
                    }
                    setBeltHover({ item, rect: e.currentTarget.getBoundingClientRect() });
                  };

                  const handleBeltDragStart = (e: DragEvent<HTMLButtonElement>) => {
                    if (!occupied) {
                      e.preventDefault();
                      return;
                    }
                    const ref: SelectedItemRef = { container: 'spdList', index: slotIdx };
                    setBeltHover(null);
                    e.dataTransfer.setData(TH4_ITEM_DRAG_MIME, JSON.stringify(ref));
                    e.dataTransfer.setData('text/plain', info.name);
                    e.dataTransfer.effectAllowed = 'move';
                    setDraggingRef(ref);
                  };

                  const handleBeltDragEnd = () => {
                    setDraggingRef(null);
                  };

                  const beltTextFallback = (
                    <div className="flex h-full w-full flex-col items-center justify-between px-1 py-1">
                      <div className="flex w-full items-center justify-end leading-none">
                        <span
                          className="font-mono text-[8px] font-bold uppercase"
                          style={{ color: accentHex }}
                        >
                          {info.shortCode}
                        </span>
                      </div>
                      {!info.isGold && (
                        <span
                          className="my-auto w-full truncate font-display text-[9px] font-semibold leading-tight"
                          style={{ color: accentHex }}
                        >
                          {info.name}
                        </span>
                      )}
                      <div className="min-h-[6px]" />
                    </div>
                  );

                  return (
                    <button
                      key={slotIdx}
                      type="button"
                      draggable={occupied}
                      onClick={() => onSelect({ container: 'spdList', index: slotIdx })}
                      onMouseEnter={handleBeltEnter}
                      onMouseLeave={() => setBeltHover(null)}
                      onDragStart={handleBeltDragStart}
                      onDragEnd={handleBeltDragEnd}
                      style={tileStyle}
                      aria-label={
                        occupied
                          ? `Belt Slot ${slotIdx + 1}: ${info.name}`
                          : `Belt Slot ${slotIdx + 1}: Empty`
                      }
                      aria-pressed={selected}
                      className={`inv-slot relative flex h-14 items-center justify-center overflow-hidden rounded-[3px] p-0.5 text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-gold-bright ${
                        occupied ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
                      }`}
                    >
                      {/* Engraved Brass Hotkey Badge (1..8) */}
                      <span className="pointer-events-none absolute top-0.5 left-0.5 z-10 rounded-xs border border-gold-dim/45 bg-obsidian/90 px-1 py-0.25 font-mono text-[8px] font-bold leading-none text-gold shadow">
                        {slotIdx + 1}
                      </span>

                      {occupied ? (
                        <>
                          <PkItemSprite
                            item={item}
                            catalogs={catalogs}
                            crispShadow
                            className="h-full w-full p-0.5"
                            fallback={beltTextFallback}
                          />

                          {info.isGold && (
                            <span className="pointer-events-none absolute right-0.5 bottom-0.5 z-10 rounded-xs border border-gold/45 bg-obsidian/88 px-1 py-0.5 font-mono text-[8px] font-bold leading-none text-rarity-rare shadow">
                              {formatCompactGold(item.ivalue)}
                            </span>
                          )}

                          {info.totalSockets > 0 && (
                            <div className="pointer-events-none absolute inset-x-0 bottom-0.5 z-10 flex items-center justify-center">
                              <span className="rounded-full bg-obsidian/75 px-1 py-0.5 shadow">
                                <SocketPips
                                  item={item}
                                  totalSockets={info.totalSockets}
                                  compact
                                />
                              </span>
                            </div>
                          )}
                        </>
                      ) : (
                        <span className="font-mono text-[9px] text-rune/45">—</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        </div>

        {/* Viewport-Safe Hover Tooltip for Belt Slots */}
        <FloatingItemTooltip
          item={beltHover?.item ?? null}
          catalogs={catalogs}
          anchorRect={beltHover?.rect ?? null}
          equippedSetCounts={equippedSetCounts}
        />
      </div>
    );
  }

  // ============================================================================
  // MODE 2: PERSONAL STASH (10×5) + SHARED STASH (100 PAGES × 10×13)
  // ============================================================================
  const personalStash = save.personalStash;
  const sharedStash = save.sharedStash;
  const currentSharedPage = sharedStash?.pages[safeStashPage] ?? null;
  const isCurrentPageLocked = safeStashPage + 1 > unlockedTabs;

  const commitPageDraft = (raw: string) => {
    const parsed = Number.parseInt(raw.trim(), 10);
    if (!Number.isFinite(parsed)) {
      setPageDraft(String(safeStashPage + 1));
      return;
    }
    const clampedPage = clampInt(parsed, 1, SHARED_STASH_PAGE_COUNT);
    setPageDraft(String(clampedPage));
    onActiveStashPageChange(clampedPage - 1);
  };

  const handlePageFormSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    commitPageDraft(pageDraft);
  };

  const commitTabsDraft = (raw: string) => {
    const parsed = Number.parseInt(raw.trim(), 10);
    if (!Number.isFinite(parsed)) {
      setTabsDraft(String(unlockedTabs));
      return;
    }
    const clampedTabs = clampInt(parsed, 1, SHARED_STASH_PAGE_COUNT);
    setTabsDraft(String(clampedTabs));
    onUnlockedStashTabsChange(clampedTabs);
  };

  const handleTabsFormSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    commitTabsDraft(tabsDraft);
  };

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.06fr)]">
      {/* Left Column: Personal Stash (10×5) + Unlocked Tabs Vault Control & Populated Pages Directory */}
      <div className="flex min-w-0 flex-col gap-4">
        {/* Personal Stash (trans, 10×5) */}
        <section className="stone-panel rounded-md p-3.5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-gold-dim/35 pb-2.5">
            <div>
              <h3 className="font-display text-sm font-semibold tracking-wider text-gold-bright uppercase">
                Personal Stash
              </h3>
              <p className="text-[11px] text-ash">
                Character-bound vault (<code className="font-mono text-gold-dim">trans</code> · 10×5)
              </p>
            </div>
            <div className="flex items-center gap-2">
              {!personalStash && (
                <span className="rounded border border-gold-dim/35 bg-stone-recessed px-2 py-0.5 font-mono text-[10px] text-rune">
                  Uninitialized
                </span>
              )}
              {renderMoveToggle('personalStash')}
            </div>
          </div>

          <ItemGrid
            title="Personal Vault"
            container="personalStash"
            cols={GRID_SPECS.personalStash.cols}
            rows={GRID_SPECS.personalStash.rows}
            grid={personalStash?.grid ?? EMPTY_PERSONAL_GRID}
            items={personalStash?.items ?? EMPTY_ITEMS}
            catalogs={catalogs}
            selectedRef={selectedRef}
            moveMode={moveMode}
            onSelect={onSelect}
            onMoveItem={(idx, col, row) =>
              handleMoveInContainer('personalStash', idx, col, row)
            }
            onAutoSort={onAutoSort ? () => onAutoSort('personalStash') : undefined}
            draggingRef={draggingRef}
            draggingSize={draggingSize}
            onDragStartItem={setDraggingRef}
            onDragEndItem={() => setDraggingRef(null)}
            onDropItem={(fromRef, col, row) =>
              handleDropToGrid(fromRef, 'personalStash', col, row)
            }
            equippedSetCounts={equippedSetCounts}
          />
        </section>

        {/* Shared Stash Vault Unlock Controls + Populated Page Quick-Jump Pills */}
        <section className="stone-panel rounded-md p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-gold-dim/35 pb-2.5">
            <div>
              <h3 className="font-display text-sm font-semibold tracking-wider text-gold-bright uppercase">
                Shared Stash Vault Access
              </h3>
              <p className="text-[11px] text-ash">
                Unlock tabs in <code className="font-mono text-gold-dim">additionalherodata</code> &amp; jump to stocked pages
              </p>
            </div>
            <span className="stone-inset rounded px-2 py-0.5 font-mono text-[11px] text-gold-bright">
              {unlockedTabs} / {SHARED_STASH_PAGE_COUNT} unlocked
            </span>
          </div>

          {/* Unlocked Stash Tabs (1..100) Control + 1-Click Unlock All 100 */}
          <div className="stone-inset rounded-md p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="th4-unlocked-stash-tabs"
                className="font-display text-xs font-semibold tracking-wider text-parchment uppercase"
              >
                Unlocked Stash Tabs
              </label>

              <button
                type="button"
                disabled={unlockedTabs >= SHARED_STASH_PAGE_COUNT}
                onClick={() => onUnlockedStashTabsChange(SHARED_STASH_PAGE_COUNT)}
                className="btn-gold rounded px-3 py-1.5 text-[11px] uppercase"
              >
                {unlockedTabs >= SHARED_STASH_PAGE_COUNT ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    All 100 Tabs Unlocked
                  </>
                ) : (
                  <>
                    <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                    Unlock All 100 Tabs
                  </>
                )}
              </button>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2.5">
              <form
                onSubmit={handleTabsFormSubmit}
                className="inline-flex items-center gap-1"
              >
                <button
                  type="button"
                  disabled={unlockedTabs <= 1}
                  onClick={() => onUnlockedStashTabsChange(Math.max(1, unlockedTabs - 1))}
                  aria-label="Decrease unlocked stash tabs"
                  className="btn-stone h-8 w-8 rounded p-0"
                >
                  <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <input
                  id="th4-unlocked-stash-tabs"
                  type="number"
                  min={1}
                  max={SHARED_STASH_PAGE_COUNT}
                  value={tabsDraft}
                  onChange={(e) => setTabsDraft(e.target.value)}
                  onBlur={() => commitTabsDraft(tabsDraft)}
                  className="stone-input h-8 w-16 rounded px-2 text-center font-mono text-xs"
                />
                <button
                  type="button"
                  disabled={unlockedTabs >= SHARED_STASH_PAGE_COUNT}
                  onClick={() =>
                    onUnlockedStashTabsChange(
                      Math.min(SHARED_STASH_PAGE_COUNT, unlockedTabs + 1),
                    )
                  }
                  aria-label="Increase unlocked stash tabs"
                  className="btn-stone h-8 w-8 rounded p-0"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </form>

              <input
                type="range"
                min={1}
                max={SHARED_STASH_PAGE_COUNT}
                value={unlockedTabs}
                onChange={(e) =>
                  onUnlockedStashTabsChange(
                    clampInt(Number(e.target.value), 1, SHARED_STASH_PAGE_COUNT),
                  )
                }
                aria-label="Unlocked stash tabs slider"
                className="sanctuary-range min-w-[120px] flex-1 cursor-pointer"
              />
            </div>

            {!save.additionalHeroData && (
              <p className="mt-2 text-[11px] text-ash/80">
                Note: <code className="font-mono text-gold-dim">additionalherodata</code> stream
                was not present in the loaded save; changing this updates the unlock count when
                supported on export.
              </p>
            )}
          </div>

          <div className="gold-divider-ornate my-3" aria-hidden="true" />

          {/* Populated Shared Stash Pages Quick-Jump Pills */}
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="font-display text-xs font-semibold tracking-wider text-gold-bright uppercase">
                Populated Pages ({populatedPages.length})
              </span>
              <span className="font-mono text-[11px] text-ash">
                {totalSharedItems} total {totalSharedItems === 1 ? 'item' : 'items'} across 100 tabs
              </span>
            </div>

            {populatedPages.length === 0 ? (
              <div className="stone-inset rounded px-3 py-4 text-center text-xs text-rune">
                All 100 shared stash pages are currently empty.
              </div>
            ) : (
              <div className="stone-inset flex max-h-48 flex-wrap gap-1.5 overflow-y-auto rounded-md p-2.5">
                {populatedPages.map(({ pageIndex, count }) => {
                  const isActive = pageIndex === safeStashPage;
                  const locked = pageIndex + 1 > unlockedTabs;
                  return (
                    <button
                      key={pageIndex}
                      type="button"
                      onClick={() => onActiveStashPageChange(pageIndex)}
                      title={
                        locked
                          ? `Page ${pageIndex + 1} (${count} items — currently locked in-game)`
                          : `Jump to Shared Stash Page ${pageIndex + 1} (${count} items)`
                      }
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded border px-2 py-1 font-mono text-[11px] transition-colors ${
                        isActive
                          ? 'border-gold-bright bg-gold/20 font-semibold text-gold-bright shadow-[0_0_10px_rgba(201,162,75,0.28)]'
                          : 'border-gold-dim/40 bg-stone-elevated/80 text-parchment hover:border-gold hover:text-gold-bright'
                      }`}
                    >
                      {locked && (
                        <Lock
                          className="h-3 w-3 shrink-0 text-crimson-bright"
                          aria-hidden="true"
                        />
                      )}
                      <span>P{pageIndex + 1}</span>
                      <span
                        className={`rounded px-1 py-0.5 text-[10px] leading-none ${
                          isActive
                            ? 'bg-gold/30 text-gold-bright'
                            : 'bg-obsidian/80 text-gold'
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Right Column: Shared Stash (100 Pages × 10×13) */}
      <section className="stone-panel min-w-0 rounded-md p-3.5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-gold-dim/35 pb-2.5">
          <div>
            <h3 className="flex items-center gap-2 font-display text-sm font-semibold tracking-wider text-gold-bright uppercase">
              <Archive className="h-4 w-4 text-gold" aria-hidden="true" />
              Shared Stash — Page {safeStashPage + 1}
            </h3>
            <p className="text-[11px] text-ash">
              100-page vault (
              <code className="font-mono text-gold-dim">{save.stashStreamName ?? 'spstash'}</code> ·
              10×13 per page)
            </p>
          </div>

          <div className="flex items-center gap-2">
            {!sharedStash && (
              <span className="rounded border border-gold-dim/35 bg-stone-recessed px-2 py-0.5 font-mono text-[10px] text-rune">
                Uninitialized
              </span>
            )}
            {renderMoveToggle('sharedStash', safeStashPage)}
          </div>
        </div>

        {/* Page Navigation Bar (single-row compact: -10 / Prev / Page X/100 / Next / +10) */}
        <div className="stone-inset mb-3 flex flex-nowrap items-center justify-between gap-1.5 overflow-x-auto rounded-md px-2 py-1.5 whitespace-nowrap">
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={safeStashPage <= 0}
              onClick={() => onActiveStashPageChange(Math.max(0, safeStashPage - 10))}
              title="Back 10 pages"
              className="btn-stone h-7 shrink-0 rounded px-1.5 font-mono text-[11px]"
            >
              -10
            </button>
            <button
              type="button"
              disabled={safeStashPage <= 0}
              onClick={() => onActiveStashPageChange(Math.max(0, safeStashPage - 1))}
              aria-label="Previous stash page"
              className="btn-stone h-7 shrink-0 gap-0.5 rounded px-1.5 text-[11px]"
            >
              <ChevronLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Prev</span>
            </button>
          </div>

          <form
            onSubmit={handlePageFormSubmit}
            className="flex shrink-0 items-center gap-1 font-mono text-[11px]"
          >
            <label htmlFor="th4-shared-stash-page" className="text-ash">
              Page
            </label>
            <input
              id="th4-shared-stash-page"
              type="number"
              min={1}
              max={SHARED_STASH_PAGE_COUNT}
              value={pageDraft}
              onChange={(e) => setPageDraft(e.target.value)}
              onBlur={() => commitPageDraft(pageDraft)}
              className="stone-input h-7 w-12 rounded px-1 text-center font-mono text-xs font-semibold text-gold-bright [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
            <span className="text-rune">/{SHARED_STASH_PAGE_COUNT}</span>
          </form>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={safeStashPage >= SHARED_STASH_PAGE_COUNT - 1}
              onClick={() =>
                onActiveStashPageChange(
                  Math.min(SHARED_STASH_PAGE_COUNT - 1, safeStashPage + 1),
                )
              }
              aria-label="Next stash page"
              className="btn-stone h-7 shrink-0 gap-0.5 rounded px-1.5 text-[11px]"
            >
              <span>Next</span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={safeStashPage >= SHARED_STASH_PAGE_COUNT - 1}
              onClick={() =>
                onActiveStashPageChange(
                  Math.min(SHARED_STASH_PAGE_COUNT - 1, safeStashPage + 10),
                )
              }
              title="Forward 10 pages"
              className="btn-stone h-7 shrink-0 rounded px-1.5 font-mono text-[11px]"
            >
              +10
            </button>
          </div>
        </div>

        {/* Locked Page Notice with 1-Click Unlock up to Current Page */}
        {isCurrentPageLocked && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded border border-crimson-bright/45 bg-crimson/15 px-3 py-1.5 text-xs text-parchment">
            <span className="inline-flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5 shrink-0 text-crimson-bright" aria-hidden="true" />
              <span>
                Page <strong>{safeStashPage + 1}</strong> is locked in-game (currently{' '}
                {unlockedTabs} unlocked).
              </span>
            </span>
            <button
              type="button"
              onClick={() => onUnlockedStashTabsChange(safeStashPage + 1)}
              className="btn-stone rounded px-2 py-0.5 text-[10px] uppercase"
            >
              Unlock up to {safeStashPage + 1}
            </button>
          </div>
        )}

        {/* Exact 10×13 Shared Stash Page Grid */}
        <ItemGrid
          title={`Shared Page ${safeStashPage + 1}`}
          container="sharedStash"
          cols={GRID_SPECS.sharedStashPage.cols}
          rows={GRID_SPECS.sharedStashPage.rows}
          grid={currentSharedPage?.grid ?? EMPTY_SHARED_GRID}
          items={currentSharedPage?.items ?? EMPTY_ITEMS}
          catalogs={catalogs}
          selectedRef={selectedRef}
          stashPage={safeStashPage}
          moveMode={moveMode}
          onSelect={onSelect}
          onMoveItem={(idx, col, row) =>
            handleMoveInContainer('sharedStash', idx, col, row, safeStashPage)
          }
          onAutoSort={
            onAutoSort ? () => onAutoSort('sharedStash', safeStashPage) : undefined
          }
          draggingRef={draggingRef}
          draggingSize={draggingSize}
          onDragStartItem={setDraggingRef}
          onDragEndItem={() => setDraggingRef(null)}
          onDropItem={(fromRef, col, row) =>
            handleDropToGrid(fromRef, 'sharedStash', col, row, safeStashPage)
          }
          equippedSetCounts={equippedSetCounts}
        />
      </section>
    </div>
  );
}
