/**
 * Item classification, tooltip metadata, socket decoding, and compact grid badge formatter
 * for Diablo: The Hell 4 (`PkItemStruct` -> `ItemDisplayInfo`).
 */

import type { GameCatalogs, GemEntry, ItemDataEntry, SetBonusTier } from '../types/catalog';
import type { ItemRarity } from '../types/index';
import type { HeroData, PkItem } from '../types/save';
import type { ItemDisplayInfo } from '../types/ui';
import { getItemGridSize } from './catalog';
import {
  CREATE_INFO_FLAGS,
  getItemIdentified,
  getItemMagical,
  isEmptyPkItem,
  isGemItemId,
  isGoldPkItem,
  isSigilItemId,
  ITEM_MAGICAL,
  MAX_SOCKETS,
  SIGIL_MISC_ID,
} from './pkitem';

const EMPTY_SOCKET_GEMS: ReadonlyArray<GemEntry | null> = [null, null, null, null, null, null];

interface CategoryMeta {
  readonly label: string;
  readonly shortCode: string;
}

function classifyCategory(
  isGold: boolean,
  isGem: boolean,
  isSigil: boolean,
  base: ItemDataEntry | null,
): CategoryMeta {
  if (isGold) return { label: 'Gold', shortCode: 'GLD' };
  if (isGem) return { label: 'Gem', shortCode: 'GEM' };
  if (isSigil) return { label: 'Sigil', shortCode: 'SGL' };
  if (!base) return { label: 'Item', shortCode: 'ITM' };

  switch (base.iType) {
    case 1:
      return { label: 'Sword', shortCode: 'SWD' };
    case 2:
      return { label: 'Axe', shortCode: 'AXE' };
    case 3:
      return { label: 'Bow', shortCode: 'BOW' };
    case 4:
      return { label: 'Mace', shortCode: 'MCE' };
    case 5:
      return { label: 'Shield', shortCode: 'SHD' };
    case 6:
    case 8:
    case 9:
      return { label: 'Armor', shortCode: 'ARM' };
    case 7:
      return { label: 'Helm', shortCode: 'HLM' };
    case 10:
      return { label: 'Staff', shortCode: 'STF' };
    case 11:
      return { label: 'Gold', shortCode: 'GLD' };
    case 12:
      return base.iLoc === 7
        ? { label: 'Sigil', shortCode: 'SGL' }
        : { label: 'Ring', shortCode: 'RNG' };
    case 13:
      return { label: 'Amulet', shortCode: 'AMU' };
    case 14:
    case 17:
      return { label: 'Belt', shortCode: 'BLT' };
    case 15:
      return { label: 'Gloves', shortCode: 'GLV' };
    case 16:
      return { label: 'Boots', shortCode: 'BTS' };
    case 18:
      return base.iLoc === 1
        ? { label: 'Throwing', shortCode: 'FLK' }
        : { label: 'Consumable', shortCode: 'OIL' };
    case 19:
      return { label: 'Trap', shortCode: 'TRP' };
    case 20:
      return { label: 'Claw', shortCode: 'CLW' };
    case 21:
    case 22:
      return { label: 'Throwing', shortCode: 'THR' };
    case 23:
      return { label: 'Firearm', shortCode: 'GUN' };
    default:
      break;
  }

  // Fallback by equip location (`iLoc`) and item class (`iClass`)
  switch (base.iLoc) {
    case 3:
      return { label: 'Armor', shortCode: 'ARM' };
    case 4:
      return { label: 'Helm', shortCode: 'HLM' };
    case 5:
      return { label: 'Ring', shortCode: 'RNG' };
    case 6:
      return { label: 'Amulet', shortCode: 'AMU' };
    case 9:
      return { label: 'Belt', shortCode: 'BLT' };
    case 10:
      return { label: 'Gloves', shortCode: 'GLV' };
    case 11:
      return { label: 'Boots', shortCode: 'BTS' };
    default:
      break;
  }

  if (base.iClass === 1) return { label: 'Weapon', shortCode: 'WPN' };
  if (base.iClass === 2) return { label: 'Armor', shortCode: 'ARM' };
  if (base.iMiscId === 0x18) return { label: 'Book', shortCode: 'BOK' };
  if (base.usable) return { label: 'Consumable', shortCode: 'POT' };
  return { label: 'Misc', shortCode: 'MSC' };
}

function formatRequirements(base: ItemDataEntry | null): string | undefined {
  if (!base) {
    return undefined;
  }
  const parts: string[] = [];
  if (base.reqStr > 0) parts.push(`Str ${base.reqStr}`);
  if (base.reqMag > 0) parts.push(`Mag ${base.reqMag}`);
  if (base.reqDex > 0) parts.push(`Dex ${base.reqDex}`);
  if (base.reqVit > 0) parts.push(`Vit ${base.reqVit}`);
  if (base.reqLvl > 0) parts.push(`Lv ${base.reqLvl}`);
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

/**
 * Resolve rich presentation metadata (`ItemDisplayInfo`) for any 64-byte `PkItem`.
 * Handles Empty, Gold, Gem, Sigil, Set, Unique, Crafted, Rare, Magic, and Normal items,
 * gracefully degrading when `catalogs` is null.
 */
export function describeItem(item: PkItem, catalogs: GameCatalogs | null): ItemDisplayInfo {
  if (isEmptyPkItem(item)) {
    return {
      isEmpty: true,
      isGold: false,
      isGem: false,
      isSigil: false,
      isUnique: false,
      isSet: false,
      isCrafted: false,
      identified: false,
      rarity: 'normal',
      name: 'Empty Slot',
      baseName: '',
      subtitle: 'Empty',
      w: 1,
      h: 1,
      ilvl: 0,
      totalSockets: 0,
      filledSockets: 0,
      socketedGems: EMPTY_SOCKET_GEMS,
      categoryLabel: 'Empty',
      shortCode: '---',
      affixLines: [],
    };
  }

  const base = catalogs?.itemById.get(item.wIndx) ?? null;
  const gem = catalogs?.gemByItemId.get(item.wIndx) ?? null;
  const hasUniqueFlag = (item.iCreateInfo & CREATE_INFO_FLAGS.UNIQUE_OR_SET) !== 0;
  const unique =
    hasUniqueFlag && item.iUniqueId >= 0
      ? (catalogs?.uniqueById.get(item.iUniqueId) ?? null)
      : null;
  const setEntry =
    unique && unique.setId >= 0 ? (catalogs?.setById.get(unique.setId) ?? null) : null;

  const isGold = isGoldPkItem(item);
  const isGem = !isGold && (isGemItemId(item.wIndx) || gem !== null);
  // Rings also carry iMiscId=0x19 with iLoc=5; Sigils are IDs 2504..2508 or iMiscId=0x19 with iLoc=7.
  const isSigil =
    !isGold &&
    !isGem &&
    (isSigilItemId(item.wIndx) ||
      (base !== null && base.iMiscId === SIGIL_MISC_ID && base.iLoc === 7));
  const identified = getItemIdentified(item);
  const magical = getItemMagical(item);

  const isSet =
    hasUniqueFlag &&
    (unique !== null ? unique.setId >= 0 : magical === ITEM_MAGICAL.UNIQUE_OR_SET);
  const isUnique = hasUniqueFlag && !isSet;
  const isCrafted = !isGold && !isGem && (item.iCreateInfo & CREATE_INFO_FLAGS.CRAFTED) !== 0;

  let rarity: ItemRarity;
  if (isGem) {
    rarity = 'gem';
  } else if (isSet) {
    rarity = 'set';
  } else if (isUnique || magical === ITEM_MAGICAL.UNIQUE_OR_SET) {
    rarity = 'unique';
  } else if (isSigil) {
    rarity = 'sigil';
  } else if (magical === ITEM_MAGICAL.RARE) {
    rarity = 'rare';
  } else if (magical === ITEM_MAGICAL.MAGIC) {
    rarity = 'magic';
  } else {
    rarity = 'normal';
  }

  const category = classifyCategory(isGold, isGem, isSigil, base);
  const baseName = isGold
    ? 'Gold'
    : gem
      ? gem.name
      : base
        ? base.name
        : `Item #${item.wIndx}`;

  const name = isGold
    ? `${item.ivalue.toLocaleString('en-US')} Gold`
    : unique
      ? unique.name
      : gem
        ? gem.name
        : baseName;

  const setName = isSet
    ? (setEntry?.name ?? (unique ? `Set #${unique.setId}` : undefined))
    : undefined;

  let subtitle: string;
  if (isGold) {
    subtitle = 'Gold Pile';
  } else if (isGem) {
    subtitle = gem ? `${gem.typeName} · Grade ${gem.grade}` : 'Socketable Gem';
  } else if (isSigil) {
    const tierLabel =
      magical === ITEM_MAGICAL.RARE
        ? 'Rare'
        : magical === ITEM_MAGICAL.MAGIC
          ? 'Magic'
          : 'Normal';
    subtitle = `${tierLabel} Sigil`;
  } else if (isSet) {
    subtitle = setName ? `Set · ${setName}` : `Set ${baseName}`;
  } else if (isUnique) {
    subtitle = `Unique ${baseName}`;
  } else if (isCrafted) {
    subtitle =
      item.bCraftTier > 0
        ? `Crafted Tier ${item.bCraftTier} ${category.label}`
        : `Crafted ${category.label}`;
  } else if (magical === ITEM_MAGICAL.RARE) {
    subtitle = `Rare ${category.label}`;
  } else if (magical === ITEM_MAGICAL.MAGIC) {
    subtitle = `Magic ${category.label}`;
  } else {
    subtitle = `Normal ${category.label}`;
  }

  const { w, h } = getItemGridSize(item, catalogs);

  const socketedGems: Array<GemEntry | null> = new Array<GemEntry | null>(MAX_SOCKETS).fill(null);
  let filledSockets = 0;
  let highestFilled = 0;
  for (let i = 0; i < MAX_SOCKETS; i++) {
    const sockId = item.iSockets[i] ?? 0;
    if (sockId !== 0) {
      filledSockets++;
      highestFilled = i + 1;
      socketedGems[i] = catalogs?.gemByItemId.get(sockId) ?? null;
    }
  }
  const totalSockets = Math.min(MAX_SOCKETS, Math.max(item.bExtraSockets, highestFilled));

  const durabilityText =
    item.iMaxDur > 0 ? `${item.iDurability} / ${item.iMaxDur}` : undefined;

  const damageText =
    base && (base.minDmg > 0 || base.maxDmg > 0)
      ? base.minDmg === base.maxDmg || base.maxDmg === 0
        ? `${base.minDmg || base.maxDmg}`
        : `${base.minDmg}–${base.maxDmg}`
      : undefined;

  const armorText =
    base && (base.minAC > 0 || base.maxAC > 0)
      ? base.minAC === base.maxAC || base.maxAC === 0
        ? `${base.minAC || base.maxAC}`
        : `${base.minAC}–${base.maxAC}`
      : undefined;

  const reqText = formatRequirements(base);

  return {
    isEmpty: false,
    isGold,
    isGem,
    isSigil,
    isUnique,
    isSet,
    isCrafted,
    identified,
    rarity,
    name,
    baseName,
    subtitle,
    setId: isSet && unique && unique.setId >= 0 ? unique.setId : undefined,
    setName,
    setTotalPieces: isSet && setEntry ? setEntry.pieceUIds.length : undefined,
    w,
    h,
    ilvl: item.iCreateLvl,
    durabilityText,
    damageText,
    armorText,
    reqText,
    gemBonusWeapon: gem?.weaponText,
    gemBonusArmor: gem?.armorText,
    totalSockets,
    filledSockets,
    socketedGems,
    categoryLabel: category.label,
    shortCode: category.shortCode,
    affixLines: unique?.affixes ?? [],
    setBonuses: setEntry?.bonuses,
  };
}

export interface EquippedSetSummary {
  readonly setId: number;
  readonly setName: string;
  readonly equippedCount: number;
  readonly totalPieces: number;
  readonly pieceNames: readonly string[];
  readonly activeTiers: readonly SetBonusTier[];
  readonly allTiers: readonly SetBonusTier[];
}

export interface EquippedSetsResult {
  readonly summaries: readonly EquippedSetSummary[];
  readonly countsBySetId: ReadonlyMap<number, number>;
}

/**
 * Inspect `hero.invBody[0..16]` to tally distinct equipped pieces per TH4 Item Set
 * and compute active vs remaining Set Bonus tiers (matching TH4 equipped set semantics).
 */
export function computeEquippedSets(
  hero: HeroData,
  catalogs: GameCatalogs | null,
): EquippedSetsResult {
  const countsBySetId = new Map<number, number>();
  if (!catalogs) {
    return { summaries: [], countsBySetId };
  }

  const seenBySet = new Map<number, Map<number, string>>();
  for (let slot = 0; slot < hero.invBody.length; slot++) {
    const item = hero.invBody[slot];
    if (!item || isEmptyPkItem(item)) continue;
    if ((item.iCreateInfo & CREATE_INFO_FLAGS.UNIQUE_OR_SET) === 0) continue;
    if (item.iUniqueId < 0) continue;

    const unique = catalogs.uniqueById.get(item.iUniqueId);
    if (!unique || unique.setId < 0) continue;

    let pieceMap = seenBySet.get(unique.setId);
    if (!pieceMap) {
      pieceMap = new Map<number, string>();
      seenBySet.set(unique.setId, pieceMap);
    }
    if (!pieceMap.has(unique.uIdx)) {
      pieceMap.set(unique.uIdx, unique.name);
    }
  }

  const summaries: EquippedSetSummary[] = [];
  for (const [setId, pieceMap] of seenBySet.entries()) {
    const setEntry = catalogs.setById.get(setId);
    const equippedCount = pieceMap.size;
    countsBySetId.set(setId, equippedCount);

    const allTiers = setEntry?.bonuses ?? [];
    const activeTiers = allTiers.filter((t) => equippedCount >= t.pieces);
    const totalPieces = setEntry ? Math.max(setEntry.pieceUIds.length, equippedCount) : equippedCount;

    summaries.push({
      setId,
      setName: setEntry?.name ?? `Set #${setId}`,
      equippedCount,
      totalPieces,
      pieceNames: Array.from(pieceMap.values()),
      activeTiers,
      allTiers,
    });
  }

  summaries.sort((a, b) => {
    if (b.activeTiers.length !== a.activeTiers.length) {
      return b.activeTiers.length - a.activeTiers.length;
    }
    if (b.equippedCount !== a.equippedCount) {
      return b.equippedCount - a.equippedCount;
    }
    return a.setName.localeCompare(b.setName);
  });

  return { summaries, countsBySetId };
}
