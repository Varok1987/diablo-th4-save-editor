import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type DragEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import {
  CheckCircle2,
  CircleDot,
  Crown,
  Footprints,
  Gem,
  Hand,
  Shield,
  Shirt,
  Sparkles,
  Sword,
  Swords,
} from 'lucide-react';
import {
  FloatingItemTooltip,
  SocketPips,
  formatCompactGold,
} from '@/components/DiabloTooltip';
import { TH4_ITEM_DRAG_MIME, parseDraggedItemRef } from '@/components/ItemGrid';
import { PkItemSprite } from '@/components/ItemSprite';
import { INVBODY_SLOTS, type InvBodySlotMeta } from '@/engine/hero';
import { computeEquippedSets, describeItem } from '@/engine/itemDisplay';
import { createEmptyPkItem } from '@/engine/pkitem';
import {
  ITEM_RARITY_META,
  type GameCatalogs,
  type HeroData,
  type PkItem,
  type SelectedItemRef,
  type WeaponSwapData,
} from '@/types';

export interface PaperdollProps {
  hero: HeroData;
  weaponSwap: WeaponSwapData | null;
  catalogs: GameCatalogs | null;
  selectedRef: SelectedItemRef | null;
  onSelect: (ref: SelectedItemRef) => void;
  draggingRef?: SelectedItemRef | null;
  onDragStartItem?: (ref: SelectedItemRef) => void;
  onDragEndItem?: () => void;
  onDropToBodySlot?: (fromRef: SelectedItemRef, slotIndex: number) => void;
}

interface SlotPlacement {
  readonly slot: number;
  readonly colStart: number;
  readonly rowStart: number;
  readonly rowSpan: number;
  readonly shortLabel: string;
}

/**
 * Symmetric 5-column × 6-row Diablo TH4 paperdoll grid mapping every `INVBODY_SLOTS[0..16]`:
 * - Col 1: Left Hand (2×4, rows 1-4) + Gloves (2×2, rows 5-6)
 * - Col 2: Left Amulet (1×1, row 2) + 4 Left Rings (rows 3-6 matching TH4 y: 86, 118, 150, 182)
 * - Col 3: Head (2×2, rows 1-2) + Chest (2×3, rows 3-5) + Belt (2×1, row 6)
 * - Col 4: Right Amulet (1×1, row 2) + 4 Right Rings (rows 3-6 matching TH4 y: 86, 118, 150, 182)
 * - Col 5: Right Hand (2×4, rows 1-4) + Boots (2×2, rows 5-6)
 */
const PAPERDOLL_PLACEMENTS: readonly SlotPlacement[] = [
  // Center Column (Head, Chest, Belt)
  { slot: 0, colStart: 3, rowStart: 1, rowSpan: 2, shortLabel: 'Head' },
  { slot: 6, colStart: 3, rowStart: 3, rowSpan: 3, shortLabel: 'Chest' },
  { slot: 7, colStart: 3, rowStart: 6, rowSpan: 1, shortLabel: 'Belt' },

  // Far Left Column (Left Hand, Gloves)
  { slot: 4, colStart: 1, rowStart: 1, rowSpan: 4, shortLabel: 'L. Hand' },
  { slot: 8, colStart: 1, rowStart: 5, rowSpan: 2, shortLabel: 'Gloves' },

  // Far Right Column (Right Hand, Boots)
  { slot: 5, colStart: 5, rowStart: 1, rowSpan: 4, shortLabel: 'R. Hand' },
  { slot: 9, colStart: 5, rowStart: 5, rowSpan: 2, shortLabel: 'Boots' },

  // Inner Left Column (Left Amulet + Left Rings 4, 3, 1, 2 in exact TH4 top-to-bottom order)
  { slot: 16, colStart: 2, rowStart: 2, rowSpan: 1, shortLabel: 'L. Amu' },
  { slot: 12, colStart: 2, rowStart: 3, rowSpan: 1, shortLabel: 'LR4' },
  { slot: 11, colStart: 2, rowStart: 4, rowSpan: 1, shortLabel: 'LR3' },
  { slot: 1, colStart: 2, rowStart: 5, rowSpan: 1, shortLabel: 'LR1' },
  { slot: 10, colStart: 2, rowStart: 6, rowSpan: 1, shortLabel: 'LR2' },

  // Inner Right Column (Right Amulet + Right Rings 4, 3, 1, 2 in exact TH4 top-to-bottom order)
  { slot: 3, colStart: 4, rowStart: 2, rowSpan: 1, shortLabel: 'R. Amu' },
  { slot: 15, colStart: 4, rowStart: 3, rowSpan: 1, shortLabel: 'RR4' },
  { slot: 14, colStart: 4, rowStart: 4, rowSpan: 1, shortLabel: 'RR3' },
  { slot: 2, colStart: 4, rowStart: 5, rowSpan: 1, shortLabel: 'RR1' },
  { slot: 13, colStart: 4, rowStart: 6, rowSpan: 1, shortLabel: 'RR2' },
];

const WEAPON_SWAP_SLOTS: ReadonlyArray<{
  readonly index: number;
  readonly setLabel: string;
  readonly handLabel: string;
  readonly fullName: string;
}> = [
  { index: 0, setLabel: 'Set 1', handLabel: 'L', fullName: 'Weapon Swap Set 1 — Left Hand' },
  { index: 1, setLabel: 'Set 1', handLabel: 'R', fullName: 'Weapon Swap Set 1 — Right Hand' },
  { index: 2, setLabel: 'Set 2', handLabel: 'L', fullName: 'Weapon Swap Set 2 — Left Hand' },
  { index: 3, setLabel: 'Set 2', handLabel: 'R', fullName: 'Weapon Swap Set 2 — Right Hand' },
];

const EMPTY_ITEM = createEmptyPkItem();

const INVBODY_META_BY_SLOT = new Map<number, InvBodySlotMeta>(
  INVBODY_SLOTS.map((meta) => [meta.slot, meta]),
);

function renderEmptySlotIcon(slot: number, compact: boolean) {
  const cls = compact ? 'h-3.5 w-3.5 text-rune/65' : 'h-5 w-5 text-rune/60';
  switch (slot) {
    case 0:
      return <Crown className={cls} aria-hidden="true" />;
    case 4:
      return <Sword className={cls} aria-hidden="true" />;
    case 5:
      return <Shield className={cls} aria-hidden="true" />;
    case 6:
      return <Shirt className={cls} aria-hidden="true" />;
    case 7:
      return <Sparkles className="h-3.5 w-3.5 text-rune/60" aria-hidden="true" />;
    case 8:
      return <Hand className={cls} aria-hidden="true" />;
    case 9:
      return <Footprints className={cls} aria-hidden="true" />;
    case 3:
    case 16:
      return <Gem className={cls} aria-hidden="true" />;
    default:
      return <CircleDot className={cls} aria-hidden="true" />;
  }
}

interface HoverState {
  item: PkItem;
  rect: DOMRect;
}

export function Paperdoll({
  hero,
  weaponSwap,
  catalogs,
  selectedRef,
  onSelect,
  draggingRef = null,
  onDragStartItem,
  onDragEndItem,
  onDropToBodySlot,
}: PaperdollProps) {
  const [hover, setHover] = useState<HoverState | null>(null);
  const [dragOverBodySlot, setDragOverBodySlot] = useState<number | null>(null);

  // Dismiss hover tooltip immediately on scroll or when dragging starts
  useEffect(() => {
    if (draggingRef) {
      setHover(null);
    } else {
      setDragOverBodySlot(null);
    }
  }, [draggingRef]);

  useEffect(() => {
    if (!hover) return;
    const dismiss = () => setHover(null);
    window.addEventListener('scroll', dismiss, { passive: true, capture: true });
    return () => {
      window.removeEventListener('scroll', dismiss, { capture: true });
    };
  }, [hover]);

  const equippedSets = useMemo(
    () => computeEquippedSets(hero, catalogs),
    [hero, catalogs],
  );

  const equippedCount = useMemo(() => {
    let count = 0;
    for (let i = 0; i < INVBODY_SLOTS.length; i++) {
      const item = hero.invBody[i];
      if (item && !describeItem(item, catalogs).isEmpty) {
        count++;
      }
    }
    return count;
  }, [hero.invBody, catalogs]);

  const handleEnter = (item: PkItem, e: MouseEvent<HTMLButtonElement>) => {
    if (draggingRef) return;
    const info = describeItem(item, catalogs);
    if (info.isEmpty) {
      setHover(null);
      return;
    }
    setHover({ item, rect: e.currentTarget.getBoundingClientRect() });
  };

  const handleLeave = () => {
    setHover(null);
  };

  const renderSlotTile = (opts: {
    item: PkItem;
    slotRef: SelectedItemRef;
    slotMetaName: string;
    shortLabel: string;
    isSelected: boolean;
    compact: boolean;
    tall: boolean;
    disabled?: boolean;
    acceptDropBodySlot?: number;
    emptyIcon: ReactNode;
    gridStyle?: CSSProperties;
    onClick: () => void;
  }) => {
    const info = describeItem(opts.item, catalogs);
    const occupied = !info.isEmpty;
    const rarityMeta = ITEM_RARITY_META[info.rarity];
    const accentHex = info.isGold ? '#f5d04c' : rarityMeta.hex;
    const isUnidentified = occupied && !info.identified && !info.isGold && !info.isGem;
    const isBeingDragged =
      draggingRef !== null &&
      draggingRef.container === opts.slotRef.container &&
      draggingRef.index === opts.slotRef.index;
    const isDropHovered =
      opts.acceptDropBodySlot !== undefined && dragOverBodySlot === opts.acceptDropBodySlot;
    const canDrag = occupied && !opts.disabled;

    const tileStyle: CSSProperties = {
      ...opts.gridStyle,
      ...(occupied
        ? {
            borderColor: isDropHovered
              ? '#34d399'
              : opts.isSelected
                ? '#e0bd6f'
                : `${accentHex}99`,
            background: isDropHovered
              ? 'linear-gradient(180deg, rgba(16, 185, 129, 0.28) 0%, rgba(15, 13, 20, 0.94) 100%)'
              : `linear-gradient(180deg, ${accentHex}22 0%, rgba(15, 13, 20, 0.94) 100%)`,
            boxShadow: isDropHovered
              ? '0 0 0 2px #34d399, 0 0 18px rgba(52, 211, 153, 0.5)'
              : opts.isSelected
                ? '0 0 0 2px #e0bd6f, 0 0 18px rgba(224, 189, 111, 0.48), inset 0 1px 0 rgba(255, 240, 200, 0.28)'
                : `inset 0 0 14px ${accentHex}1c, inset 0 1px 0 rgba(255, 255, 255, 0.08)`,
          }
        : isDropHovered
          ? {
              borderColor: '#34d399',
              background:
                'linear-gradient(180deg, rgba(16, 185, 129, 0.24) 0%, rgba(12, 16, 14, 0.94) 100%)',
              boxShadow: '0 0 0 2px #34d399, 0 0 18px rgba(52, 211, 153, 0.45)',
            }
          : opts.isSelected
            ? {
                borderColor: '#e0bd6f',
                boxShadow: '0 0 0 2px #e0bd6f, 0 0 16px rgba(224, 189, 111, 0.4)',
              }
            : {}),
      ...(isBeingDragged ? { opacity: 0.48, borderStyle: 'dashed' } : {}),
    };

    const handleSlotDragStart = (e: DragEvent<HTMLButtonElement>) => {
      if (!canDrag) {
        e.preventDefault();
        return;
      }
      setHover(null);
      e.dataTransfer.setData(TH4_ITEM_DRAG_MIME, JSON.stringify(opts.slotRef));
      e.dataTransfer.setData('text/plain', info.name);
      e.dataTransfer.effectAllowed = 'move';
      onDragStartItem?.(opts.slotRef);
    };

    const handleSlotDragEnd = () => {
      setDragOverBodySlot(null);
      onDragEndItem?.();
    };

    const handleSlotDragOver = (e: DragEvent<HTMLButtonElement>) => {
      if (opts.acceptDropBodySlot === undefined || !onDropToBodySlot) return;
      const hasPayload =
        draggingRef !== null || e.dataTransfer.types.includes(TH4_ITEM_DRAG_MIME);
      if (!hasPayload) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (dragOverBodySlot !== opts.acceptDropBodySlot) {
        setDragOverBodySlot(opts.acceptDropBodySlot);
      }
    };

    const handleSlotDragLeave = (e: DragEvent<HTMLButtonElement>) => {
      if (opts.acceptDropBodySlot === undefined) return;
      const nextTarget = e.relatedTarget as Node | null;
      if (nextTarget && e.currentTarget.contains(nextTarget)) return;
      setDragOverBodySlot((prev) => (prev === opts.acceptDropBodySlot ? null : prev));
    };

    const handleSlotDrop = (e: DragEvent<HTMLButtonElement>) => {
      if (opts.acceptDropBodySlot === undefined || !onDropToBodySlot) return;
      const fromRef = draggingRef ?? parseDraggedItemRef(e.dataTransfer);
      if (!fromRef) return;
      e.preventDefault();
      setDragOverBodySlot(null);
      onDropToBodySlot(fromRef, opts.acceptDropBodySlot);
      onDragEndItem?.();
    };

    const textFallback = (
      <div className="flex h-full w-full flex-col items-center justify-between">
        <div className="flex w-full items-center justify-between gap-0.5 leading-none">
          <span
            className={`truncate font-mono font-bold tracking-wider uppercase ${
              opts.compact ? 'text-[8px]' : 'text-[9px]'
            }`}
            style={{ color: accentHex }}
          >
            {info.shortCode}
          </span>
        </div>

        <div className="my-auto flex w-full flex-col items-center justify-center px-0.5">
          <span
            className={`w-full font-display font-semibold leading-tight ${
              opts.compact
                ? 'truncate text-[9px]'
                : opts.tall
                  ? 'line-clamp-3 text-[11px]'
                  : 'line-clamp-2 text-[10px]'
            }`}
            style={{ color: accentHex }}
          >
            {info.isGold ? formatCompactGold(opts.item.ivalue) : info.name}
          </span>
          {opts.tall && !info.isGold && (
            <span className="mt-1 hidden w-full truncate font-sans text-[9px] text-ash/85 sm:block">
              {info.baseName !== info.name ? info.baseName : info.categoryLabel}
            </span>
          )}
        </div>

        {!opts.compact && info.totalSockets === 0 && (
          <span className="truncate font-mono text-[8px] tracking-wide text-ash/60 uppercase">
            {opts.shortLabel}
          </span>
        )}
      </div>
    );

    return (
      <button
        type="button"
        disabled={opts.disabled}
        draggable={canDrag}
        onClick={opts.onClick}
        onMouseEnter={(e) => handleEnter(opts.item, e)}
        onMouseLeave={handleLeave}
        onDragStart={handleSlotDragStart}
        onDragEnd={handleSlotDragEnd}
        onDragOver={handleSlotDragOver}
        onDragLeave={handleSlotDragLeave}
        onDrop={handleSlotDrop}
        style={tileStyle}
        aria-label={
          occupied
            ? `${opts.slotMetaName}: ${info.name} (${rarityMeta.label})`
            : `${opts.slotMetaName}: Empty`
        }
        aria-pressed={opts.isSelected}
        className={`inv-slot group relative flex min-w-0 flex-col items-center justify-center overflow-hidden rounded-[3px] text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-gold-bright ${
          occupied
            ? opts.compact
              ? 'p-0.5'
              : info.totalSockets > 0
                ? 'px-1 pt-1 pb-3.5'
                : 'p-1'
            : opts.compact
              ? 'justify-between px-1 py-1'
              : 'justify-between px-1.5 py-1.5'
        } ${
          opts.disabled
            ? 'cursor-not-allowed opacity-45'
            : canDrag
              ? 'cursor-grab active:cursor-grabbing'
              : 'cursor-pointer'
        }`}
      >
        {occupied ? (
          <>
            {/* Authentic Diablo Item Sprite (falls back cleanly to text if atlas unavailable) */}
            <PkItemSprite
              item={opts.item}
              catalogs={catalogs}
              crispShadow
              className="h-full max-h-[92%] w-full max-w-[92%] object-contain"
              fallback={textFallback}
            />

            {/* Subtle Unidentified Corner Tag */}
            {isUnidentified && (
              <span
                className="pointer-events-none absolute top-0.5 right-0.5 z-10 rounded-xs bg-crimson/90 px-1 font-mono text-[8px] font-bold leading-tight text-white shadow"
                title="Unidentified"
              >
                ?
              </span>
            )}

            {/* Overlaid Bottom Socket Pips */}
            {info.totalSockets > 0 && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0.5 z-10 flex items-center justify-center">
                <span className="inline-flex items-center rounded-full bg-obsidian/80 px-1 py-0.5 shadow">
                  <SocketPips
                    item={opts.item}
                    totalSockets={info.totalSockets}
                    compact
                  />
                </span>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="flex w-full items-center justify-between gap-0.5 leading-none">
              <span
                className={`truncate font-mono text-rune/80 uppercase ${
                  opts.compact ? 'text-[8px]' : 'text-[9px]'
                }`}
              >
                {opts.shortLabel}
              </span>
            </div>
            <div className="my-auto flex flex-col items-center justify-center gap-0.5 opacity-75 transition-opacity group-hover:opacity-100">
              {opts.emptyIcon}
            </div>
            <div className="min-h-[8px]" />
          </>
        )}
      </button>
    );
  };

  return (
    <div className="stone-panel min-w-0 rounded-md p-3.5">
      {/* Header */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-gold-dim/35 pb-2.5">
        <div>
          <h3 className="font-display text-sm font-semibold tracking-wider text-gold-bright uppercase">
            Equipment Paperdoll
          </h3>
          <p className="text-[11px] text-ash">17 TH4 Body Slots · Click any slot to inspect</p>
        </div>
        <span className="stone-inset rounded px-2 py-0.5 font-mono text-[11px] text-gold">
          {equippedCount} / {INVBODY_SLOTS.length}
        </span>
      </div>

      {/* Symmetric 5-Col × 6-Row Gothic Paperdoll Well */}
      <div className="stone-inset relative overflow-hidden rounded-md p-2.5">
        {/* Subtle Sanctuary torchlight aura & etched warrior torso silhouette watermark */}
        <div
          className="pointer-events-none absolute inset-0 rounded-md opacity-25"
          style={{
            background:
              'radial-gradient(ellipse 52% 62% at 50% 46%, rgba(201, 162, 75, 0.22), transparent 72%)',
          }}
          aria-hidden="true"
        />
        <svg
          viewBox="0 0 220 260"
          className="pointer-events-none absolute inset-0 m-auto h-[88%] w-[88%] text-gold opacity-[0.08]"
          fill="currentColor"
          aria-hidden="true"
        >
          {/* Classic Diablo armored hero silhouette framing Head, Shoulders, Chest, Gauntlets & Belt */}
          <circle cx="110" cy="40" r="21" />
          <path d="M110 66c-28 0-48 12-56 26l-10 38c-2 8 3 14 11 14h10l6-24 6 58c1 8 6 12 13 12h40c7 0 12-4 13-12l6-58 6 24h10c8 0 13-6 11-14l-10-38c-8-14-28-26-56-26z" />
          <path d="M78 196h64l8 48c1 7-4 12-11 12h-18l-8-34h-6l-8 34H81c-7 0-12-5-11-12l8-48z" />
        </svg>

        <div
          className="relative grid w-full gap-1.5"
          style={{
            gridTemplateColumns:
              'minmax(0, 1.75fr) minmax(0, 1.18fr) minmax(0, 1.85fr) minmax(0, 1.18fr) minmax(0, 1.75fr)',
            gridTemplateRows: 'repeat(6, 48px)',
          }}
        >
          {PAPERDOLL_PLACEMENTS.map((p) => {
            const meta = INVBODY_META_BY_SLOT.get(p.slot);
            const item = hero.invBody[p.slot] ?? EMPTY_ITEM;
            const isSelected =
              selectedRef?.container === 'invBody' && selectedRef.index === p.slot;
            const compact = (meta?.w ?? 1) === 1 && (meta?.h ?? 1) === 1;
            const tall = p.rowSpan >= 3;

            return (
              <div
                key={p.slot}
                style={{
                  gridColumn: `${p.colStart} / span 1`,
                  gridRow: `${p.rowStart} / span ${p.rowSpan}`,
                }}
                className="flex min-w-0"
              >
                {renderSlotTile({
                  item,
                  slotRef: { container: 'invBody', index: p.slot },
                  slotMetaName: meta?.name ?? p.shortLabel,
                  shortLabel: p.shortLabel,
                  isSelected,
                  compact,
                  tall,
                  acceptDropBodySlot: p.slot,
                  emptyIcon: renderEmptySlotIcon(p.slot, compact),
                  gridStyle: { width: '100%', height: '100%' },
                  onClick: () => onSelect({ container: 'invBody', index: p.slot }),
                })}
              </div>
            );
          })}
        </div>
      </div>

      {/* Weapon Swap Bar (4 slots: Set 1 L/R, Set 2 L/R) */}
      <div className="gold-divider-ornate my-3" aria-hidden="true" />

      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Swords className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
            <span className="font-display text-xs font-semibold tracking-wider text-gold-bright uppercase">
              Weapon Swap
            </span>
          </div>
          {!weaponSwap ? (
            <span className="font-mono text-[10px] text-rune">No wpnswp stream in save</span>
          ) : (
            <span className="font-mono text-[10px] text-ash">Set 1 &amp; Set 2</span>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          {[0, 2].map((setStart) => {
            const setNum = setStart === 0 ? 1 : 2;
            const pair = WEAPON_SWAP_SLOTS.slice(setStart, setStart + 2);
            return (
              <div key={setNum} className="stone-inset rounded p-2">
                <div className="mb-1.5 text-center font-mono text-[10px] tracking-widest text-gold-dim uppercase">
                  Set {setNum}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {pair.map((ws) => {
                    const item = weaponSwap?.items[ws.index] ?? EMPTY_ITEM;
                    const isSelected =
                      selectedRef?.container === 'weaponSwap' && selectedRef.index === ws.index;
                    return (
                      <div key={ws.index} className="h-[82px] min-w-0">
                        {renderSlotTile({
                          item,
                          slotRef: { container: 'weaponSwap', index: ws.index },
                          slotMetaName: ws.fullName,
                          shortLabel: `${ws.setLabel} ${ws.handLabel}`,
                          isSelected,
                          compact: false,
                          tall: false,
                          disabled: !weaponSwap,
                          emptyIcon:
                            ws.handLabel === 'L' ? (
                              <Sword className="h-4 w-4 text-rune/55" aria-hidden="true" />
                            ) : (
                              <Shield className="h-4 w-4 text-rune/55" aria-hidden="true" />
                            ),
                          gridStyle: { width: '100%', height: '100%' },
                          onClick: () => {
                            if (weaponSwap) {
                              onSelect({ container: 'weaponSwap', index: ws.index });
                            }
                          },
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Active Equipped Set Bonuses Tracker */}
      {equippedSets.summaries.length > 0 && (
        <>
          <hr className="gold-divider my-3.5" />
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-rarity-set" aria-hidden="true" />
                <span className="font-display text-xs font-semibold tracking-wider text-rarity-set uppercase">
                  Equipped Sets
                </span>
              </div>
              <span className="font-mono text-[10px] text-ash">
                {equippedSets.summaries.length} active
              </span>
            </div>

            <div className="space-y-2">
              {equippedSets.summaries.map((setInfo) => (
                <div
                  key={setInfo.setId}
                  className="stone-inset rounded border border-rarity-set/30 px-2.5 py-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-display text-xs font-semibold text-rarity-set">
                      {setInfo.setName}
                    </span>
                    <span className="shrink-0 rounded border border-rarity-set/45 bg-rarity-set/12 px-1.5 py-0.25 font-mono text-[10px] font-semibold text-rarity-set">
                      {setInfo.equippedCount}/{setInfo.totalPieces}
                    </span>
                  </div>

                  {setInfo.allTiers.length > 0 && (
                    <div className="mt-1.5 space-y-1">
                      {setInfo.allTiers.map((tier) => {
                        const unlocked = setInfo.equippedCount >= tier.pieces;
                        return (
                          <div
                            key={tier.pieces}
                            className={`rounded px-1.5 py-1 text-[10px] leading-snug ${
                              unlocked
                                ? 'bg-rarity-set/10 text-rarity-set'
                                : 'bg-obsidian/45 text-ash/65'
                            }`}
                          >
                            <div className="flex items-center gap-1 font-mono font-semibold">
                              {unlocked && (
                                <CheckCircle2
                                  className="h-2.5 w-2.5 shrink-0 text-rarity-set"
                                  aria-hidden="true"
                                />
                              )}
                              <span>({tier.pieces}) Set:</span>
                            </div>
                            <div className="mt-0.5 pl-3.5">
                              {tier.lines.map((line, i) => (
                                <div key={i}>{line}</div>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {/* Viewport-Safe Hover Diablo Tooltip */}
      <FloatingItemTooltip
        item={hover?.item ?? null}
        catalogs={catalogs}
        anchorRect={hover?.rect ?? null}
        equippedSetCounts={equippedSets.countsBySetId}
      />
    </div>
  );
}
