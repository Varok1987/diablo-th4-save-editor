import { useEffect, useMemo, useState } from 'react';
import {
  Anvil,
  ArrowRightLeft,
  ChevronDown,
  ChevronRight,
  Coins,
  Copy,
  Dices,
  Flame,
  Gem,
  Grid2x2,
  Hammer,
  PackageOpen,
  Shield,
  Sparkles,
  Swords,
  Trash2,
  Wrench,
} from 'lucide-react';
import { PkItemSprite, SpellSprite } from '@/components/ItemSprite';
import { RarityBadge } from '@/components/RarityBadge';
import { SocketEditor } from '@/components/SocketEditor';
import { StonePanel } from '@/components/StonePanel';
import {
  CREATE_INFO_FLAGS,
  INVBODY_SLOTS,
  ITEM_MAGICAL,
  MAX_CRAFT_TIER,
  MAX_GOLD_STACK_NORMAL,
  MAX_GOLD_STACK_SANITIZER,
  clonePkItem,
  describeItem,
  encodeBId,
  generateItemSeed,
  getItemAtRef,
  getItemIdentified,
  getItemMagical,
  isEmptyPkItem,
} from '@/engine';
import { ITEM_RARITY_META } from '@/types';
import type { GameCatalogs, ItemDataEntry } from '@/types/catalog';
import type { LoadedSave, PkItem } from '@/types/save';
import type { SelectedItemRef, SpawnTargetContainer } from '@/types/ui';

export interface ItemInspectorProps {
  save: LoadedSave;
  selectedRef: SelectedItemRef | null;
  catalogs: GameCatalogs | null;
  onUpdateItem: (ref: SelectedItemRef, nextItem: PkItem) => void;
  onDeleteItem: (ref: SelectedItemRef) => void;
  onCloneItem: (ref: SelectedItemRef) => void;
  onEquipToSlot: (ref: SelectedItemRef, slotIndex: number) => void;
  onOpenForgeForSlot?: () => void;
  activeStashPage?: number;
  onTransferItem?: (
    ref: SelectedItemRef,
    target: SpawnTargetContainer,
    stashPage?: number,
  ) => void;
  equippedSetCounts?: ReadonlyMap<number, number>;
}

const WEAPON_SWAP_SLOT_NAMES = [
  'Set 1 Left Hand',
  'Set 1 Right Hand',
  'Set 2 Left Hand',
  'Set 2 Right Hand',
] as const;

const MAGICAL_TIER_OPTIONS: ReadonlyArray<{ readonly value: number; readonly label: string }> = [
  { value: ITEM_MAGICAL.NORMAL, label: '0 — Normal' },
  { value: ITEM_MAGICAL.MAGIC, label: '1 — Magic' },
  { value: ITEM_MAGICAL.RARE, label: '2 — Rare / Unique' },
  { value: ITEM_MAGICAL.UNIQUE_OR_SET, label: '3 — Set' },
];

/** Resolve compatible `InvBody[0..16]` slots from TH4 `ItemDataEntry.iLoc`. */
function getCompatibleInvBodySlots(baseItem: ItemDataEntry | null): readonly number[] {
  if (!baseItem) return [];
  switch (baseItem.iLoc) {
    case 4:
      return [0]; // Head
    case 3:
      return [6]; // Chest
    case 9:
      return [7]; // Belt
    case 10:
      return [8]; // Gloves
    case 11:
      return [9]; // Boots
    case 5:
      return [1, 2, 10, 11, 12, 13, 14, 15]; // 8 Ring slots
    case 6:
      return [3, 16]; // 2 Amulet slots
    case 1:
    case 2:
      return [4, 5]; // Left Hand / Right Hand (1H, 2H, Shields)
    default:
      return [];
  }
}

function describeContainerSlot(ref: SelectedItemRef): string {
  switch (ref.container) {
    case 'invBody': {
      const slotMeta = INVBODY_SLOTS[ref.index];
      return slotMeta
        ? `Equipped — ${slotMeta.name} (Slot #${ref.index})`
        : `Equipped — Body Slot #${ref.index}`;
    }
    case 'invList':
      return `Backpack (10×7) — Item #${ref.index + 1}`;
    case 'spdList':
      return `Belt Quick-Slot — Slot #${ref.index + 1}`;
    case 'sigilList':
      return `Sigil Bag (10×7) — Sigil #${ref.index + 1}`;
    case 'personalStash':
      return `Personal Stash (10×5) — Item #${ref.index + 1}`;
    case 'sharedStash':
      return `Shared Stash — Page ${(ref.stashPage ?? 0) + 1}, Item #${ref.index + 1}`;
    case 'weaponSwap': {
      const swapName = WEAPON_SWAP_SLOT_NAMES[ref.index] ?? `Swap #${ref.index + 1}`;
      return `Weapon Swap — ${swapName}`;
    }
    default:
      return `Slot #${ref.index}`;
  }
}

function clampInt(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.trunc(val)));
}

function parseIntField(raw: string, fallback: number): number {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === '-') return fallback;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function formatSeedHex32(seed: bigint): string {
  const u32 = BigInt.asUintN(32, seed);
  return `0x${u32.toString(16).toUpperCase().padStart(8, '0')}`;
}

function formatSeedHex64(seed: bigint): string {
  const u64 = BigInt.asUintN(64, seed);
  return `0x${u64.toString(16).toUpperCase().padStart(16, '0')}`;
}

function parseSeedInput(raw: string): bigint | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const val = BigInt(trimmed);
    return BigInt.asIntN(64, val);
  } catch {
    return null;
  }
}

export function ItemInspector({
  save,
  selectedRef,
  catalogs,
  onUpdateItem,
  onDeleteItem,
  onCloneItem,
  onEquipToSlot,
  onOpenForgeForSlot,
  activeStashPage,
  onTransferItem,
  equippedSetCounts,
}: ItemInspectorProps) {
  const item = useMemo(
    () => (selectedRef ? getItemAtRef(save, selectedRef) : null),
    [save, selectedRef],
  );

  const info = useMemo(
    () => (item ? describeItem(item, catalogs) : null),
    [item, catalogs],
  );

  const baseItem = useMemo(
    () => (item && !isEmptyPkItem(item) ? (catalogs?.itemById.get(item.wIndx) ?? null) : null),
    [item, catalogs],
  );

  const itemSpellId = baseItem?.iSpell && baseItem.iSpell > 0 ? baseItem.iSpell : 0;
  const spellEntry = useMemo(
    () =>
      itemSpellId > 0
        ? (catalogs?.classData.spells?.find((s) => s.id === itemSpellId) ?? null)
        : null,
    [itemSpellId, catalogs],
  );

  const compatibleSlots = useMemo(
    () =>
      selectedRef && selectedRef.container !== 'invBody'
        ? getCompatibleInvBodySlots(baseItem)
        : [],
    [selectedRef, baseItem],
  );

  // Pick the first currently empty compatible body slot as default equip target
  const defaultEquipSlot = useMemo(() => {
    if (compatibleSlots.length === 0) return -1;
    for (const slotIdx of compatibleSlots) {
      const existing = save.hero.invBody[slotIdx];
      if (!existing || isEmptyPkItem(existing)) {
        return slotIdx;
      }
    }
    return compatibleSlots[0]!;
  }, [compatibleSlots, save.hero.invBody]);

  const [chosenEquipSlot, setChosenEquipSlot] = useState<number>(defaultEquipSlot);
  const [seedDraft, setSeedDraft] = useState<string>('');
  const [seedError, setSeedError] = useState<string | null>(null);
  const [expandSocketForMisc, setExpandSocketForMisc] = useState<boolean>(false);
  const [transferStashPage, setTransferStashPage] = useState<number>(() =>
    clampInt(activeStashPage ?? 0, 0, 99),
  );

  useEffect(() => {
    if (activeStashPage !== undefined) {
      setTransferStashPage(clampInt(activeStashPage, 0, 99));
    }
  }, [activeStashPage]);

  const refKey = selectedRef
    ? `${selectedRef.container}:${selectedRef.index}:${selectedRef.stashPage ?? ''}`
    : 'none';

  useEffect(() => {
    setChosenEquipSlot(defaultEquipSlot);
  }, [refKey, defaultEquipSlot]);

  useEffect(() => {
    setExpandSocketForMisc(false);
  }, [refKey]);

  useEffect(() => {
    if (item && !isEmptyPkItem(item)) {
      setSeedDraft(item.iSeed.toString());
      setSeedError(null);
    } else {
      setSeedDraft('');
      setSeedError(null);
    }
  }, [refKey, item?.iSeed]);

  // Empty Selection or Empty Slot State
  if (!selectedRef || !item || isEmptyPkItem(item) || !info || info.isEmpty) {
    const slotTitle = selectedRef ? describeContainerSlot(selectedRef) : 'No Slot Selected';
    const isSelectedEmptySlot = Boolean(selectedRef);

    return (
      <StonePanel
        title="Item Inspector"
        subtitle={slotTitle}
        headerRight={
          onOpenForgeForSlot ? (
            <button
              type="button"
              onClick={onOpenForgeForSlot}
              className="btn-gold rounded px-3 py-1.5 text-[11px] uppercase"
            >
              <Anvil className="h-3.5 w-3.5" aria-hidden="true" />
              Open Item Forge
            </button>
          ) : undefined
        }
      >
        <div className="stone-inset flex flex-col items-center justify-center rounded-md border-dashed border-gold-dim/40 px-5 py-10 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-gold-dim/45 bg-stone-elevated text-gold-dim">
            <PackageOpen className="h-5 w-5" aria-hidden="true" />
          </div>
          <h3 className="font-display text-sm font-semibold tracking-wider text-parchment uppercase">
            {isSelectedEmptySlot ? 'Empty Equipment / Inventory Slot' : 'Select an Item to Inspect'}
          </h3>
          <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-ash">
            {isSelectedEmptySlot
              ? `Currently inspecting ${slotTitle}. This slot holds no item (wIndx = 0xFFFF). Choose an occupied slot or forge a new Unique, Set, Gem, Sigil, or Base item.`
              : 'Click any equipped piece, backpack item, belt slot, sigil, or stash item to edit its rarity, level, durability, seed, enchants, and 6 sockets.'}
          </p>
          {onOpenForgeForSlot && (
            <button
              type="button"
              onClick={onOpenForgeForSlot}
              className="btn-gold mt-4 rounded px-4 py-2 text-xs uppercase"
            >
              <Anvil className="h-4 w-4" aria-hidden="true" />
              Open Sanctuary Item Forge
            </button>
          )}
        </div>
      </StonePanel>
    );
  }

  const rarityMeta = ITEM_RARITY_META[info.rarity];
  const identified = getItemIdentified(item);
  const magical = getItemMagical(item);

  const isGearForSockets =
    !info.isGold &&
    !info.isGem &&
    !info.isSigil &&
    (baseItem?.iClass === 1 ||
      baseItem?.iClass === 2 ||
      baseItem?.iLoc === 5 ||
      baseItem?.iLoc === 6 ||
      info.totalSockets > 0);

  const mutateItem = (mutator: (draft: PkItem) => void) => {
    const next = clonePkItem(item);
    mutator(next);
    onUpdateItem(selectedRef, next);
  };

  const handleToggleIdentified = (checked: boolean) => {
    mutateItem((draft) => {
      draft.bId = encodeBId(getItemMagical(draft), checked);
    });
  };

  const handleMagicalChange = (nextMagical: number) => {
    const clamped = clampInt(nextMagical, 0, 3);
    mutateItem((draft) => {
      draft.bId = encodeBId(clamped, getItemIdentified(draft));
    });
  };

  const handleMaxRepair = () => {
    mutateItem((draft) => {
      const targetMax =
        draft.iMaxDur > 0
          ? draft.iMaxDur
          : baseItem && baseItem.maxDur > 0
            ? baseItem.maxDur
            : baseItem && baseItem.minDur > 0
              ? baseItem.minDur
              : 100;
      draft.iMaxDur = clampInt(targetMax, 1, 65535);
      draft.iDurability = draft.iMaxDur;
    });
  };

  const handleRefillCharges = () => {
    mutateItem((draft) => {
      if (draft.iMaxCharges > 0) {
        draft.iCharges = draft.iMaxCharges;
      }
    });
  };

  const handleRerollSeed = () => {
    const freshSeed = generateItemSeed();
    setSeedDraft(freshSeed.toString());
    setSeedError(null);
    mutateItem((draft) => {
      draft.iSeed = freshSeed;
    });
  };

  const handleCommitSeedDraft = () => {
    const parsed = parseSeedInput(seedDraft);
    if (parsed === null) {
      setSeedError('Enter a valid signed 64-bit decimal or 0x hex integer.');
      return;
    }
    setSeedError(null);
    setSeedDraft(parsed.toString());
    if (parsed !== item.iSeed) {
      mutateItem((draft) => {
        draft.iSeed = parsed;
      });
    }
  };

  const handleEnchantChange = (nextType: number, nextLevel: number) => {
    const clampedType = clampInt(nextType, 0, 255);
    const clampedLevel = clampInt(nextLevel, 0, 255);
    mutateItem((draft) => {
      draft.bEnchantType = clampedType;
      draft.bEnchantLevel = clampedLevel;
      if (clampedType > 0 || clampedLevel > 0) {
        draft.iCreateInfo = (draft.iCreateInfo | CREATE_INFO_FLAGS.ENHANCED) >>> 0;
      } else {
        draft.iCreateInfo = (draft.iCreateInfo & ~CREATE_INFO_FLAGS.ENHANCED) >>> 0;
      }
    });
  };

  const activeEquipSlot = compatibleSlots.includes(chosenEquipSlot)
    ? chosenEquipSlot
    : defaultEquipSlot;

  const singleSlotMeta =
    compatibleSlots.length === 1 ? INVBODY_SLOTS[compatibleSlots[0]!] : null;

  return (
    <StonePanel
      title="Item Inspector"
      subtitle={describeContainerSlot(selectedRef)}
      headerRight={
        <div className="flex items-center gap-1.5">
          <RarityBadge rarity={info.rarity} />
          <span className="inline-flex items-center gap-1 rounded border border-gold-dim/35 bg-stone-recessed px-2 py-0.5 font-mono text-[11px] text-ash">
            <Grid2x2 className="h-3 w-3 text-gold-dim" aria-hidden="true" />
            {info.w}×{info.h}
          </span>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {/* Gothic Relic Item Preview Card */}
        <div
          className={`diablo-tooltip relative overflow-hidden rounded-md border px-4 py-4 text-left ${rarityMeta.borderClass}`}
          style={{
            background: `radial-gradient(ellipse 90% 42% at 50% 0%, ${rarityMeta.hex}18 0%, rgba(16, 14, 21, 0.97) 58%, rgba(10, 9, 13, 0.99) 100%)`,
            boxShadow: `var(--shadow-tooltip), inset 0 0 28px ${rarityMeta.hex}18`,
          }}
        >
          {/* Glowing Rarity Crown Bar */}
          <div
            className="pointer-events-none absolute inset-x-0 top-0 h-[2px]"
            style={{
              background: `linear-gradient(90deg, transparent 5%, ${rarityMeta.hex}cc 50%, transparent 95%)`,
            }}
            aria-hidden="true"
          />

          <div className="flex items-start gap-3">
            {/* Carved Dark-Stone Backlit Item Pedestal */}
            <div
              className={`stone-inset relative flex h-20 w-16 shrink-0 items-center justify-center rounded border ${rarityMeta.borderClass}`}
              style={{
                background: `radial-gradient(circle at 50% 45%, ${rarityMeta.hex}32 0%, rgba(12, 10, 16, 0.96) 76%)`,
                boxShadow: `var(--shadow-stone-inset), 0 0 18px ${rarityMeta.hex}34`,
              }}
            >
              <PkItemSprite
                item={item}
                catalogs={catalogs}
                alt={info.name}
                crispShadow
                className="h-full w-full p-1"
                fallback={
                  <span className={`font-display text-xs font-bold ${rarityMeta.textClass}`}>
                    {info.shortCode}
                  </span>
                }
              />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className={`diablo-tooltip-title text-base leading-snug ${rarityMeta.textClass}`}>
                  {info.name}
                </h3>
                {!identified && (
                  <span className="rounded border border-crimson-bright/50 bg-crimson/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-crimson-bright uppercase">
                    Unidentified
                  </span>
                )}
              </div>

              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ash">
                <span>{info.subtitle}</span>
                {info.baseName && info.baseName !== info.name && (
                  <>
                    <span className="text-rune">•</span>
                    <span className="text-parchment/80">{info.baseName}</span>
                  </>
                )}
              </div>

              {info.setName && (
                <div className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-rarity-set">
                  <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Set: {info.setName}</span>
                </div>
              )}

              <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px]">
                <span className="rounded border border-gold-dim/40 bg-obsidian/80 px-2 py-0.5 text-gold-bright">
                  {info.categoryLabel} ({info.shortCode})
                </span>
                <span className="text-ash">
                  iLvl <strong className="text-parchment">{info.ilvl}</strong>
                  {' · '}ID <strong className="text-parchment">#{item.wIndx}</strong>
                  {(item.iCreateInfo & CREATE_INFO_FLAGS.UNIQUE_OR_SET) !== 0 && (
                    <>
                      {' · '}uIdx <strong className="text-rarity-unique">#{item.iUniqueId}</strong>
                    </>
                  )}
                </span>
              </div>
            </div>
          </div>

          {/* Item Stats Strip */}
          {(info.damageText ||
            info.armorText ||
            info.durabilityText ||
            info.reqText ||
            info.gemBonusWeapon ||
            info.gemBonusArmor ||
            info.totalSockets > 0 ||
            itemSpellId > 0 ||
            item.iMaxCharges > 0) && (
            <>
              <hr className="gold-divider my-3" />
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                {info.damageText && (
                  <span className="inline-flex items-center gap-1 text-parchment">
                    <Swords className="h-3.5 w-3.5 text-crimson-bright" aria-hidden="true" />
                    Damage: <strong className="font-mono">{info.damageText}</strong>
                  </span>
                )}
                {info.armorText && (
                  <span className="inline-flex items-center gap-1 text-parchment">
                    <Shield className="h-3.5 w-3.5 text-mana-bright" aria-hidden="true" />
                    Armor: <strong className="font-mono">{info.armorText}</strong>
                  </span>
                )}
                {info.durabilityText && (
                  <span className="inline-flex items-center gap-1 text-ash">
                    <Hammer className="h-3.5 w-3.5 text-gold-dim" aria-hidden="true" />
                    Durability: <strong className="font-mono text-parchment">{info.durabilityText}</strong>
                  </span>
                )}
                {info.totalSockets > 0 && (
                  <span className="inline-flex items-center gap-1 text-rarity-gem">
                    <Gem className="h-3.5 w-3.5" aria-hidden="true" />
                    Sockets:{' '}
                    <strong className="font-mono">
                      {info.filledSockets}/{info.totalSockets}
                    </strong>
                  </span>
                )}
                {itemSpellId > 0 ? (
                  <span className="inline-flex items-center gap-1.5 rounded border border-gold-dim/40 bg-obsidian/70 px-2 py-0.5 text-rarity-magic">
                    <SpellSprite
                      spellId={itemSpellId}
                      catalogs={catalogs}
                      variant={item.iMaxCharges > 0 ? 'orange' : 'blue'}
                      alt={spellEntry?.name ?? `Spell #${itemSpellId}`}
                      className="h-[22px] w-[22px] shrink-0 rounded-[2px] border border-gold-dim/60"
                    />
                    <span className="font-medium text-parchment">
                      {spellEntry?.name ?? `Spell #${itemSpellId}`}
                    </span>
                    {item.iMaxCharges > 0 && (
                      <span className="font-mono text-[11px] text-gold-bright">
                        ({item.iCharges}/{item.iMaxCharges})
                      </span>
                    )}
                  </span>
                ) : item.iMaxCharges > 0 ? (
                  <span className="inline-flex items-center gap-1 text-rarity-magic">
                    Charges:{' '}
                    <strong className="font-mono">
                      {item.iCharges}/{item.iMaxCharges}
                    </strong>
                  </span>
                ) : null}
                {info.reqText && (
                  <span className="text-ash">
                    Req: <span className="font-mono text-parchment/90">{info.reqText}</span>
                  </span>
                )}
              </div>

              {(info.gemBonusWeapon || info.gemBonusArmor) && (
                <div className="mt-2 grid grid-cols-1 gap-1 rounded border border-rarity-gem/25 bg-obsidian/70 px-2.5 py-2 text-xs sm:grid-cols-2">
                  {info.gemBonusWeapon && (
                    <div className="text-parchment">
                      <span className="font-mono text-[10px] text-crimson-bright uppercase">
                        Weapon:{' '}
                      </span>
                      {info.gemBonusWeapon}
                    </div>
                  )}
                  {info.gemBonusArmor && (
                    <div className="text-parchment">
                      <span className="font-mono text-[10px] text-mana-bright uppercase">
                        Armor:{' '}
                      </span>
                      {info.gemBonusArmor}
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {/* Decoded TH4 Unique / Set Affix Lines */}
          {info.affixLines.length > 0 && (
            <>
              <hr className="gold-divider my-2.5" />
              <ul className="space-y-0.5 text-xs leading-snug text-rarity-magic">
                {info.affixLines.map((line, idx) => (
                  <li key={`${idx}:${line}`} className="diablo-tooltip-stat">
                    {line}
                  </li>
                ))}
              </ul>
            </>
          )}

          {/* Set Piece-Count Bonus Tiers */}
          {info.setBonuses && info.setBonuses.length > 0 && (() => {
            const equippedPieces =
              info.setId !== undefined && equippedSetCounts
                ? (equippedSetCounts.get(info.setId) ?? 0)
                : null;
            return (
              <>
                <hr className="gold-divider my-2.5" />
                <div className="space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-[11px] font-semibold tracking-wider text-rarity-set uppercase">
                      Set Bonuses
                    </span>
                    {equippedPieces !== null && (
                      <span className="rounded border border-rarity-set/45 bg-rarity-set/12 px-1.5 py-0.25 font-mono text-[10px] font-semibold text-rarity-set">
                        {equippedPieces}
                        {info.setTotalPieces ? `/${info.setTotalPieces}` : ''} equipped
                      </span>
                    )}
                  </div>
                  {info.setBonuses.map((tier) => {
                    const tierActive = equippedPieces === null || equippedPieces >= tier.pieces;
                    return (
                      <div
                        key={tier.pieces}
                        className={`space-y-0.5 rounded border px-2 py-1.5 ${
                          tierActive
                            ? 'border-rarity-set/35 bg-rarity-set/8'
                            : 'border-gold-dim/18 bg-obsidian/45 opacity-60'
                        }`}
                      >
                        <div
                          className={`font-mono text-[10px] font-semibold ${
                            tierActive ? 'text-rarity-set' : 'text-ash'
                          }`}
                        >
                          ({tier.pieces}) Set{equippedPieces !== null && tierActive ? ' ✓' : ''}:
                        </div>
                        <ul
                          className={`space-y-0.5 pl-2 text-[11px] leading-snug ${
                            tierActive ? 'text-rarity-set' : 'text-ash/80'
                          }`}
                        >
                          {tier.lines.map((line, idx) => (
                            <li key={`${tier.pieces}:${idx}:${line}`}>{line}</li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              </>
            );
          })()}
        </div>

        {/* Quick Action Bar: Equip to Slot, Clone, Delete */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-gold-dim/30 bg-stone-elevated/60 px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {compatibleSlots.length === 1 && singleSlotMeta && (
              <button
                type="button"
                onClick={() => onEquipToSlot(selectedRef, singleSlotMeta.slot)}
                className="btn-gold rounded px-3 py-1.5 text-xs uppercase"
                title={`Equip item to ${singleSlotMeta.name} (InvBody[${singleSlotMeta.slot}])`}
              >
                <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                Equip to {singleSlotMeta.name}
              </button>
            )}

            {compatibleSlots.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  value={String(activeEquipSlot)}
                  onChange={(e) => setChosenEquipSlot(Number(e.target.value))}
                  aria-label="Choose equipment body slot"
                  className="stone-input rounded px-2 py-1.5 text-xs"
                >
                  {compatibleSlots.map((slotIdx) => {
                    const meta = INVBODY_SLOTS[slotIdx];
                    const occupant = save.hero.invBody[slotIdx];
                    const occupied = occupant && !isEmptyPkItem(occupant);
                    const occInfo = occupied ? describeItem(occupant, catalogs) : null;
                    return (
                      <option key={slotIdx} value={String(slotIdx)}>
                        {meta?.name ?? `Slot ${slotIdx}`} —{' '}
                        {occInfo ? `Occupied (${occInfo.name})` : 'Empty'}
                      </option>
                    );
                  })}
                </select>
                <button
                  type="button"
                  disabled={activeEquipSlot < 0}
                  onClick={() => onEquipToSlot(selectedRef, activeEquipSlot)}
                  className="btn-gold rounded px-3 py-1.5 text-xs uppercase"
                >
                  <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                  Equip
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => onCloneItem(selectedRef)}
              className="btn-stone rounded px-3 py-1.5 text-xs uppercase"
              title="Duplicate this item with a fresh RNG seed"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              Clone
            </button>
          </div>

          <button
            type="button"
            onClick={() => onDeleteItem(selectedRef)}
            className="btn-crimson rounded px-3 py-1.5 text-xs uppercase"
            title="Permanently remove this item from the container"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Delete
          </button>
        </div>

        {/* 1-Click Cross-Container Transfer Bar */}
        {onTransferItem && (() => {
          const canSendToBelt =
            selectedRef.container !== 'spdList' &&
            info.w === 1 &&
            info.h === 1 &&
            (info.isGold ||
              info.isGem ||
              Boolean(baseItem?.usable) ||
              baseItem?.iClass === 3 ||
              baseItem?.iType === 18);
          const alreadyOnSelectedSharedPage =
            selectedRef.container === 'sharedStash' &&
            (selectedRef.stashPage ?? 0) === transferStashPage;

          return (
            <div className="rounded-md border border-gold-dim/30 bg-stone-elevated/45 px-3 py-2.5">
              <div className="mb-2 flex items-center gap-1.5 font-mono text-[10px] tracking-wider text-ash uppercase">
                <ArrowRightLeft className="h-3 w-3 text-gold" aria-hidden="true" />
                <span>Move To Container</span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {selectedRef.container !== 'invList' && (
                  <button
                    type="button"
                    onClick={() => onTransferItem(selectedRef, 'invList')}
                    className="btn-stone rounded px-2.5 py-1 text-[11px] uppercase"
                    title="Transfer item to Backpack (10×7)"
                  >
                    Backpack
                  </button>
                )}

                {selectedRef.container !== 'personalStash' && (
                  <button
                    type="button"
                    onClick={() => onTransferItem(selectedRef, 'personalStash')}
                    className="btn-stone rounded px-2.5 py-1 text-[11px] uppercase"
                    title="Transfer item to Personal Stash (10×5)"
                  >
                    Personal Stash
                  </button>
                )}

                {selectedRef.container !== 'sigilList' && (
                  <button
                    type="button"
                    onClick={() => onTransferItem(selectedRef, 'sigilList')}
                    className={`rounded px-2.5 py-1 text-[11px] uppercase ${
                      info.isSigil
                        ? 'btn-gold'
                        : 'btn-stone'
                    }`}
                    title="Transfer item to Sigil Bag (10×7)"
                  >
                    Sigil Bag
                  </button>
                )}

                {canSendToBelt && (
                  <button
                    type="button"
                    onClick={() => onTransferItem(selectedRef, 'spdList')}
                    className="btn-stone rounded px-2.5 py-1 text-[11px] uppercase"
                    title="Transfer 1×1 item to Belt Quick-Slot"
                  >
                    Belt
                  </button>
                )}

                {/* Shared Stash Page Selector + 1-Click Transfer */}
                <div className="inline-flex items-center gap-1 rounded border border-gold-dim/30 bg-stone-recessed p-0.5">
                  <select
                    aria-label="Target Shared Stash Tab"
                    value={String(transferStashPage)}
                    onChange={(e) =>
                      setTransferStashPage(clampInt(Number(e.target.value), 0, 99))
                    }
                    className="bg-transparent px-1.5 py-0.5 font-mono text-[11px] text-parchment focus:outline-none cursor-pointer"
                  >
                    {Array.from({ length: 100 }, (_, i) => (
                      <option key={i} value={String(i)} className="bg-obsidian text-parchment">
                        Tab #{i + 1}
                      </option>
                    ))}
                  </select>
                  {!alreadyOnSelectedSharedPage && (
                    <button
                      type="button"
                      onClick={() =>
                        onTransferItem(selectedRef, 'sharedStash', transferStashPage)
                      }
                      className="btn-stone rounded px-2 py-0.5 text-[11px] uppercase"
                      title={`Transfer item to Shared Stash Tab #${transferStashPage + 1}`}
                    >
                      Shared #{transferStashPage + 1}
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })()}

        {/* Editable Properties Grid */}
        <div className="stone-card rounded-md p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <h4 className="font-display text-xs font-semibold tracking-wider text-gold-bright uppercase">
              Item Attributes &amp; Binary Fields
            </h4>
            <span className="shrink-0 whitespace-nowrap font-mono text-[10px] text-rune">
              v{item.wItemVer} · flags 0x
              {(item.iCreateInfo >>> 0).toString(16).toUpperCase().padStart(2, '0')} · bId 0x
              {item.bId.toString(16).toUpperCase().padStart(2, '0')}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {/* Identified & Rarity / Magical Tier */}
            <div className="flex flex-col justify-end gap-1">
              <span className="font-mono text-[11px] text-ash uppercase">Status</span>
              <div className="stone-inset flex items-center justify-between gap-2 rounded px-3 py-1.5">
                <label
                  htmlFor="inspector-identified"
                  className="flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap text-xs font-medium text-parchment select-none"
                >
                  <input
                    id="inspector-identified"
                    type="checkbox"
                    checked={identified}
                    onChange={(e) => handleToggleIdentified(e.target.checked)}
                    className="h-3.5 w-3.5 accent-gold cursor-pointer"
                  />
                  Identified
                </label>
                <span
                  className={`shrink-0 whitespace-nowrap font-mono text-[10px] uppercase ${
                    identified ? 'text-gold-bright' : 'text-crimson-bright'
                  }`}
                >
                  {identified ? 'ID’d' : 'Unid'}
                </span>
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="inspector-magical"
                className="font-mono text-[11px] text-ash uppercase"
              >
                Rarity / Magical Tier (0–3)
              </label>
              <select
                id="inspector-magical"
                value={String(Math.min(3, magical))}
                onChange={(e) => handleMagicalChange(Number(e.target.value))}
                className="stone-input rounded px-2.5 py-1.5 text-xs"
              >
                {MAGICAL_TIER_OPTIONS.map((opt) => (
                  <option key={opt.value} value={String(opt.value)}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Item Level & Magic Find */}
            <div className="flex flex-col gap-1">
              <label
                htmlFor="inspector-ilvl"
                className="font-mono text-[11px] text-ash uppercase"
              >
                Item Level (iCreateLvl)
              </label>
              <input
                id="inspector-ilvl"
                type="number"
                min={-32768}
                max={32767}
                value={item.iCreateLvl}
                onChange={(e) => {
                  const val = clampInt(parseIntField(e.target.value, item.iCreateLvl), -32768, 32767);
                  mutateItem((draft) => {
                    draft.iCreateLvl = val;
                  });
                }}
                className="stone-input rounded px-2.5 py-1.5 font-mono text-xs"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="inspector-mf"
                className="font-mono text-[11px] text-ash uppercase"
              >
                Magic Find Snapshot (iMF)
              </label>
              <input
                id="inspector-mf"
                type="number"
                min={-32768}
                max={32767}
                value={item.iMF}
                onChange={(e) => {
                  const val = clampInt(parseIntField(e.target.value, item.iMF), -32768, 32767);
                  mutateItem((draft) => {
                    draft.iMF = val;
                  });
                }}
                className="stone-input rounded px-2.5 py-1.5 font-mono text-xs"
              />
            </div>

            {/* Durability & Max Durability + Max Repair */}
            <div className="stone-inset rounded p-2.5 sm:col-span-2">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-ash uppercase">
                  Durability (Cur / Max)
                </span>
                <button
                  type="button"
                  onClick={handleMaxRepair}
                  className="btn-stone rounded px-2.5 py-1 text-[11px] uppercase"
                  title="Restore current durability to maximum durability"
                >
                  <Wrench className="h-3 w-3 text-gold" aria-hidden="true" />
                  Max Repair
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min={0}
                  max={65535}
                  aria-label="Current Durability"
                  value={item.iDurability}
                  onChange={(e) => {
                    const val = clampInt(parseIntField(e.target.value, item.iDurability), 0, 65535);
                    mutateItem((draft) => {
                      draft.iDurability = val;
                    });
                  }}
                  className="stone-input rounded px-2.5 py-1.5 font-mono text-xs"
                />
                <input
                  type="number"
                  min={0}
                  max={65535}
                  aria-label="Max Durability"
                  value={item.iMaxDur}
                  onChange={(e) => {
                    const val = clampInt(parseIntField(e.target.value, item.iMaxDur), 0, 65535);
                    mutateItem((draft) => {
                      draft.iMaxDur = val;
                    });
                  }}
                  className="stone-input rounded px-2.5 py-1.5 font-mono text-xs"
                />
              </div>
            </div>

            {/* Charges & Max Charges */}
            <div className="stone-inset rounded p-2.5 sm:col-span-2">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {itemSpellId > 0 && (
                    <SpellSprite
                      spellId={itemSpellId}
                      catalogs={catalogs}
                      variant={item.iMaxCharges > 0 ? 'orange' : 'blue'}
                      alt={spellEntry?.name ?? `Spell #${itemSpellId}`}
                      className="h-[22px] w-[22px] shrink-0 rounded-[2px] border border-gold-dim/60"
                    />
                  )}
                  <span className="font-mono text-[11px] text-ash uppercase">
                    {itemSpellId > 0 && spellEntry
                      ? `${spellEntry.name} — Charges (Cur / Max)`
                      : 'Spell Charges (Cur / Max)'}
                  </span>
                </div>
                {item.iMaxCharges > 0 && item.iCharges < item.iMaxCharges && (
                  <button
                    type="button"
                    onClick={handleRefillCharges}
                    className="btn-stone rounded px-2 py-0.5 text-[11px] uppercase"
                  >
                    Refill
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min={0}
                  max={65535}
                  aria-label="Current Charges"
                  value={item.iCharges}
                  onChange={(e) => {
                    const val = clampInt(parseIntField(e.target.value, item.iCharges), 0, 65535);
                    mutateItem((draft) => {
                      draft.iCharges = val;
                    });
                  }}
                  className="stone-input rounded px-2.5 py-1.5 font-mono text-xs"
                />
                <input
                  type="number"
                  min={0}
                  max={65535}
                  aria-label="Max Charges"
                  value={item.iMaxCharges}
                  onChange={(e) => {
                    const val = clampInt(parseIntField(e.target.value, item.iMaxCharges), 0, 65535);
                    mutateItem((draft) => {
                      draft.iMaxCharges = val;
                    });
                  }}
                  className="stone-input rounded px-2.5 py-1.5 font-mono text-xs"
                />
              </div>
            </div>

            {/* Gold / Value */}
            <div className="flex flex-col gap-1 sm:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="inspector-value"
                  className="inline-flex items-center gap-1 font-mono text-[11px] text-ash uppercase"
                >
                  <Coins className="h-3 w-3 text-gold" aria-hidden="true" />
                  {info.isGold ? 'Gold Pile Amount (ivalue)' : 'Gold / Base Value (ivalue)'}
                </label>
                {info.isGold && (
                  <span className="font-mono text-[10px] text-rune">
                    Normal cap: {MAX_GOLD_STACK_NORMAL.toLocaleString()} · Sanitizer cap:{' '}
                    {MAX_GOLD_STACK_SANITIZER.toLocaleString()}
                  </span>
                )}
              </div>
              <input
                id="inspector-value"
                type="number"
                min={0}
                max={0x7fffffff}
                value={item.ivalue}
                onChange={(e) => {
                  const val = clampInt(parseIntField(e.target.value, item.ivalue), 0, 0x7fffffff);
                  mutateItem((draft) => {
                    draft.ivalue = val;
                  });
                }}
                className="stone-input rounded px-2.5 py-1.5 font-mono text-xs"
              />
            </div>

            {/* RNG Seed (bigint hex/dec + Reroll Seed) */}
            <div className="stone-inset rounded p-2.5 sm:col-span-2">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="inspector-seed"
                  className="font-mono text-[11px] text-ash uppercase"
                >
                  RNG Seed (iSeed — Dec / Hex)
                </label>
                <button
                  type="button"
                  onClick={handleRerollSeed}
                  className="btn-stone rounded px-2.5 py-1 text-[11px] uppercase"
                  title="Generate a fresh signed 32-bit TH4 RNG seed (rerolls random affixes & stat rolls on reload)"
                >
                  <Dices className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
                  Reroll Seed
                </button>
              </div>
              <div className="flex flex-col gap-1.5">
                <input
                  id="inspector-seed"
                  type="text"
                  value={seedDraft}
                  onChange={(e) => {
                    setSeedDraft(e.target.value);
                    const parsed = parseSeedInput(e.target.value);
                    if (parsed !== null) {
                      setSeedError(null);
                    }
                  }}
                  onBlur={handleCommitSeedDraft}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      handleCommitSeedDraft();
                    }
                  }}
                  placeholder="Decimal or 0x hex"
                  className="stone-input rounded px-2.5 py-1.5 font-mono text-xs"
                />
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-rune">
                  <span>32-bit: {formatSeedHex32(item.iSeed)}</span>
                  <span>64-bit: {formatSeedHex64(item.iSeed)}</span>
                </div>
                {seedError && <p className="text-[11px] text-crimson-bright">{seedError}</p>}
              </div>
            </div>

            {/* Temper / Enchant Type & Level */}
            <div className="flex flex-col gap-1">
              <label
                htmlFor="inspector-enchant-type"
                className="inline-flex items-center gap-1 font-mono text-[11px] text-ash uppercase"
              >
                <Flame className="h-3 w-3 text-rarity-sigil" aria-hidden="true" />
                Temper / Enchant Type
              </label>
              <input
                id="inspector-enchant-type"
                type="number"
                min={0}
                max={255}
                value={item.bEnchantType}
                onChange={(e) =>
                  handleEnchantChange(
                    parseIntField(e.target.value, item.bEnchantType),
                    item.bEnchantLevel,
                  )
                }
                className="stone-input rounded px-2.5 py-1.5 font-mono text-xs"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="inspector-enchant-level"
                className="font-mono text-[11px] text-ash uppercase"
              >
                Temper / Enchant Level
              </label>
              <input
                id="inspector-enchant-level"
                type="number"
                min={0}
                max={255}
                value={item.bEnchantLevel}
                onChange={(e) =>
                  handleEnchantChange(
                    item.bEnchantType,
                    parseIntField(e.target.value, item.bEnchantLevel),
                  )
                }
                className="stone-input rounded px-2.5 py-1.5 font-mono text-xs"
              />
            </div>

            {/* Craft Tier */}
            <div className="flex flex-col gap-1 sm:col-span-2">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="inspector-craft-tier"
                  className="font-mono text-[11px] text-ash uppercase"
                >
                  Craft Tier (0–{MAX_CRAFT_TIER})
                </label>
                {info.isCrafted && (
                  <span className="rounded border border-gold-dim/45 bg-gold/10 px-1.5 py-0.5 font-mono text-[10px] text-gold-bright">
                    Crafted Flag Active (0x10)
                  </span>
                )}
              </div>
              <input
                id="inspector-craft-tier"
                type="number"
                min={0}
                max={MAX_CRAFT_TIER}
                value={item.bCraftTier}
                onChange={(e) => {
                  const val = clampInt(
                    parseIntField(e.target.value, item.bCraftTier),
                    0,
                    MAX_CRAFT_TIER,
                  );
                  mutateItem((draft) => {
                    draft.bCraftTier = val;
                  });
                }}
                className="stone-input rounded px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
          </div>
        </div>

        {/* Embedded 6-Socket Gem Editor (auto-shown for gear; toggleable for other items) */}
        {isGearForSockets ? (
          <SocketEditor
            item={item}
            catalogs={catalogs}
            onChange={(nextItem) => onUpdateItem(selectedRef, nextItem)}
          />
        ) : (
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => setExpandSocketForMisc((prev) => !prev)}
              className="btn-stone w-full justify-between rounded px-3.5 py-2 text-xs uppercase"
            >
              <span className="inline-flex items-center gap-2">
                <Gem className="h-3.5 w-3.5 text-rarity-gem" aria-hidden="true" />
                Advanced Socket Editor (Non-Gear Item)
              </span>
              {expandSocketForMisc ? (
                <ChevronDown className="h-4 w-4 text-ash" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-4 w-4 text-ash" aria-hidden="true" />
              )}
            </button>
            {expandSocketForMisc && (
              <SocketEditor
                item={item}
                catalogs={catalogs}
                onChange={(nextItem) => onUpdateItem(selectedRef, nextItem)}
              />
            )}
          </div>
        )}
      </div>
    </StonePanel>
  );
}
