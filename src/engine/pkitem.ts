/**
 * 64-byte (`0x40`) `PkItemStruct` binary parser, serializer, item spawners,
 * and socket/gem helpers for Diablo: The Hell 4 (v0.872, Save Version 31 / `0x1F`).
 *
 * Verified against `PackItem_64B` (`0x01F95D52`), `UnPackItem_64B` (`0x01FDFFEB`),
 * `RecreateItem` (`0x01E3CD49..0x01E3D176`), and live v0.872 `.ssv` saves.
 */

import type { GemEntry, ItemDataEntry, UniqueEntry } from '../types/catalog';
import type { FixedTuple5, FixedTuple6, PkItem } from '../types/save';

export const PKITEM_SIZE = 0x40; // 64 bytes
export const EMPTY_ITEM_INDEX = 0xffff;
export const ITEM_DATA_COUNT = 2895; // [0x0313C794] in v0.872
export const CURRENT_ITEM_VER = 7; // Native v0.872 item format version (RecreateItem checks >= 5 vs < 5)
export const CURRENT_SAVE_VER = 0x1f; // 31

export const GOLD_ITEM_INDEX = 0;
export const MAX_GOLD_STACK_NORMAL = 100_000_000;
export const MAX_GOLD_STACK_SANITIZER = 200_000_000;

export const GEM_ITEM_ID_MIN = 0x04d6; // 1238
export const GEM_ITEM_ID_MAX = 0x054d; // 1357

export const SIGIL_ITEM_ID_MIN = 0x09c8; // 2504
export const SIGIL_ITEM_ID_MAX = 0x09cc; // 2508
export const SIGIL_MISC_ID = 0x19;

export const MAX_SOCKETS = 6;
export const MAX_CRAFT_AFFIXES = 5;
export const MAX_CRAFT_TIER = 8;

export const CREATE_INFO_FLAGS = {
  PLAIN: 0x00000000,
  CRAFT_BASE_ROLL: 0x00000001,
  ENHANCED: 0x00000002,
  FORCE_RARE: 0x00000004,
  SPECIAL_SEED: 0x00000008,
  CRAFTED: 0x00000010,
  UNIQUE_OR_SET: 0x00000020,
  ONLY_GOOD: 0x00000040,
  BOSS_TIER: 0x00000080,
  UPER_BIT8: 0x00000100,
  NO_UNIQUE: 0x00000200,
  TOWN_SHOP_MASK: 0x00007c00,
  SETUP_ALL_FLAG: 0x00008000,
  EXACT_PLAIN: 0x00010000,
} as const;

export const ITEM_MAGICAL = {
  NORMAL: 0,
  MAGIC: 1,
  RARE: 2,
  UNIQUE_OR_SET: 3,
} as const;

export type ItemMagicalValue = (typeof ITEM_MAGICAL)[keyof typeof ITEM_MAGICAL];

export interface SocketSetResult {
  readonly item: PkItem;
  readonly totalSockets: number;
  readonly highestFilled: number;
  readonly bExtraSockets: number;
  /**
   * True when `wItemVer >= 5` and item is Magic/Rare/Unique/Set (non-crafted) and
   * `totalSockets > highestFilled`: TH4 `RecreateItem` (`0x01E3D139`) trims empty
   * extra sockets above `max(innate, highestFilled)` on reload!
   */
  readonly emptySocketsMayTrimOnReload: boolean;
  readonly warning?: string;
}

export interface CreateUniqueOptions {
  wItemVer?: number;
  wSaveVer?: number;
  iCreateInfo?: number;
  iSeed?: bigint;
  iCreateLvl?: number;
  /** When true, allow `iCreateLvl` below `unique.minLvl` instead of flooring at `unique.minLvl`. */
  forceCreateLvl?: boolean;
  iMF?: number;
  magical?: number;
  identified?: boolean;
  ivalue?: number;
  iDurability?: number;
  iMaxDur?: number;
  iCharges?: number;
  iMaxCharges?: number;
  totalSockets?: number;
  gemIds?: readonly number[];
  enchantType?: number;
  enchantLevel?: number;
}

export interface CreateBaseItemOptions {
  quality?: 'normal' | 'magic' | 'rare' | 'crafted';
  wItemVer?: number;
  wSaveVer?: number;
  iCreateInfo?: number;
  iSeed?: bigint;
  iCreateLvl?: number;
  iMF?: number;
  magical?: number;
  identified?: boolean;
  ivalue?: number;
  iDurability?: number;
  iMaxDur?: number;
  iCharges?: number;
  iMaxCharges?: number;
  totalSockets?: number;
  gemIds?: readonly number[];
  craftAffixes?: readonly number[];
  craftTier?: number;
  enchantType?: number;
  enchantLevel?: number;
}

/** Generate a non-zero signed 32-bit RNG seed sign-extended to 64-bit bigint (matching TH4 `cdq`). */
export function generateItemSeed(): bigint {
  let raw = 0;
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    const arr = new Int32Array(1);
    while (raw === 0) {
      globalThis.crypto.getRandomValues(arr);
      raw = arr[0] | 0;
    }
  } else {
    while (raw === 0) {
      raw = (Math.floor(Math.random() * 0x100000000) | 0);
    }
  }
  return BigInt(raw);
}

export function encodeBId(magical: number, identified: boolean): number {
  return (((magical & 0x7f) << 1) | (identified ? 1 : 0)) & 0xff;
}

export function getItemIdentified(item: PkItem): boolean {
  return (item.bId & 1) !== 0;
}

export function getItemMagical(item: PkItem): number {
  return (item.bId >>> 1) & 0x7f;
}

export function isEmptyPkItem(item: PkItem): boolean {
  return item.wIndx === EMPTY_ITEM_INDEX || item.wIndx >= ITEM_DATA_COUNT;
}

export function isGoldPkItem(item: PkItem): boolean {
  return !isEmptyPkItem(item) && item.wIndx === GOLD_ITEM_INDEX;
}

export function isGemItemId(itemId: number): boolean {
  return itemId >= GEM_ITEM_ID_MIN && itemId <= GEM_ITEM_ID_MAX;
}

export function isSigilItemId(itemId: number): boolean {
  return itemId >= SIGIL_ITEM_ID_MIN && itemId <= SIGIL_ITEM_ID_MAX;
}

/**
 * Parse a 64-byte (`0x40`) `PkItemStruct` from a `DataView` at `offset`.
 * Always parses all 64 bytes (even for empty slots) and stores a cloned `rawBytes` backup.
 */
export function parsePkItem(view: DataView, offset = 0): PkItem {
  if (offset < 0 || offset + PKITEM_SIZE > view.byteLength) {
    throw new RangeError(
      `parsePkItem: offset ${offset} + ${PKITEM_SIZE} exceeds buffer length ${view.byteLength}`,
    );
  }

  const rawBytes = new Uint8Array(view.buffer, view.byteOffset + offset, PKITEM_SIZE).slice();

  const wItemVer = view.getUint16(offset + 0x00, true);
  const wSaveVer = view.getUint16(offset + 0x02, true);
  const iCreateInfo = view.getUint32(offset + 0x04, true);
  const iSeed = view.getBigInt64(offset + 0x08, true);
  const iCreateLvl = view.getInt16(offset + 0x10, true);
  const iMF = view.getInt16(offset + 0x12, true);
  const wIndx = view.getUint16(offset + 0x14, true);
  const iUniqueId = view.getInt16(offset + 0x16, true);
  const bId = view.getUint8(offset + 0x18);
  const ivalue = view.getInt32(offset + 0x19, true);
  const iDurability = view.getUint16(offset + 0x1d, true);
  const iMaxDur = view.getUint16(offset + 0x1f, true);
  const iCharges = view.getUint16(offset + 0x21, true);
  const iMaxCharges = view.getUint16(offset + 0x23, true);
  const bExtraSockets = view.getUint8(offset + 0x25);

  const iSockets: FixedTuple6 = [
    view.getUint16(offset + 0x26, true),
    view.getUint16(offset + 0x28, true),
    view.getUint16(offset + 0x2a, true),
    view.getUint16(offset + 0x2c, true),
    view.getUint16(offset + 0x2e, true),
    view.getUint16(offset + 0x30, true),
  ];

  const iCraftAffixes: FixedTuple5 = [
    view.getInt16(offset + 0x32, true),
    view.getInt16(offset + 0x34, true),
    view.getInt16(offset + 0x36, true),
    view.getInt16(offset + 0x38, true),
    view.getInt16(offset + 0x3a, true),
  ];

  const bEnchantType = view.getUint8(offset + 0x3c);
  const bEnchantLevel = view.getUint8(offset + 0x3d);
  const bCraftTier = view.getUint8(offset + 0x3e);
  const bField3E = view.getUint8(offset + 0x3f);

  return {
    wItemVer,
    wSaveVer,
    iCreateInfo,
    iSeed,
    iCreateLvl,
    iMF,
    wIndx,
    iUniqueId,
    bId,
    ivalue,
    iDurability,
    iMaxDur,
    iCharges,
    iMaxCharges,
    bExtraSockets,
    iSockets,
    iCraftAffixes,
    bEnchantType,
    bEnchantLevel,
    bField3E,
    bCraftTier,
    rawBytes,
  };
}

/** Convenience wrapper to parse a 64-byte `PkItemStruct` directly from a `Uint8Array`. */
export function parsePkItemFromBytes(bytes: Uint8Array, offset = 0): PkItem {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return parsePkItem(view, offset);
}

/**
 * Serialize a `PkItem` into `out` starting at `offset` (64 bytes, LE).
 * Copies `rawBytes` first when present, then writes all 64 mapped bytes from fields,
 * guaranteeing 100% bit-exact untouched round-trips while always reflecting edits.
 */
export function serializePkItem(item: PkItem, out: Uint8Array, offset = 0): Uint8Array {
  if (offset < 0 || offset + PKITEM_SIZE > out.byteLength) {
    throw new RangeError(
      `serializePkItem: offset ${offset} + ${PKITEM_SIZE} exceeds buffer length ${out.byteLength}`,
    );
  }

  if (item.rawBytes && item.rawBytes.byteLength === PKITEM_SIZE) {
    out.set(item.rawBytes, offset);
  } else {
    out.fill(0, offset, offset + PKITEM_SIZE);
  }

  const view = new DataView(out.buffer, out.byteOffset + offset, PKITEM_SIZE);
  view.setUint16(0x00, item.wItemVer & 0xffff, true);
  view.setUint16(0x02, item.wSaveVer & 0xffff, true);
  view.setUint32(0x04, item.iCreateInfo >>> 0, true);
  view.setBigInt64(0x08, BigInt.asIntN(64, item.iSeed), true);
  view.setInt16(0x10, item.iCreateLvl, true);
  view.setInt16(0x12, item.iMF, true);
  view.setUint16(0x14, item.wIndx & 0xffff, true);
  view.setInt16(0x16, item.iUniqueId, true);
  view.setUint8(0x18, item.bId & 0xff);
  view.setInt32(0x19, item.ivalue | 0, true);
  view.setUint16(0x1d, item.iDurability & 0xffff, true);
  view.setUint16(0x1f, item.iMaxDur & 0xffff, true);
  view.setUint16(0x21, item.iCharges & 0xffff, true);
  view.setUint16(0x23, item.iMaxCharges & 0xffff, true);
  view.setUint8(0x25, item.bExtraSockets & 0xff);

  for (let i = 0; i < MAX_SOCKETS; i++) {
    view.setUint16(0x26 + i * 2, (item.iSockets[i] ?? 0) & 0xffff, true);
  }
  for (let i = 0; i < MAX_CRAFT_AFFIXES; i++) {
    view.setInt16(0x32 + i * 2, item.iCraftAffixes[i] ?? -1, true);
  }

  view.setUint8(0x3c, item.bEnchantType & 0xff);
  view.setUint8(0x3d, item.bEnchantLevel & 0xff);
  view.setUint8(0x3e, item.bCraftTier & 0xff);
  view.setUint8(0x3f, item.bField3E & 0xff);

  return out;
}

/** Allocate and return a standalone 64-byte `Uint8Array` for a `PkItem`. */
export function pkItemToBytes(item: PkItem): Uint8Array {
  const out = new Uint8Array(PKITEM_SIZE);
  serializePkItem(item, out, 0);
  return out;
}

/** Deep-clone a `PkItem` including its socket/craft tuples and optional `rawBytes`. */
export function clonePkItem(item: PkItem): PkItem {
  return {
    ...item,
    iSockets: [...item.iSockets] as FixedTuple6,
    iCraftAffixes: [...item.iCraftAffixes] as FixedTuple5,
    rawBytes: item.rawBytes ? item.rawBytes.slice() : undefined,
  };
}

/** Create an empty `PkItem` slot (`wIndx = 0xFFFF`, matching `PackItem_Save` `0x01FE2A14`). */
export function createEmptyPkItem(): PkItem {
  return {
    wItemVer: 0,
    wSaveVer: CURRENT_SAVE_VER,
    iCreateInfo: 0,
    iSeed: 0n,
    iCreateLvl: 0,
    iMF: 0,
    wIndx: EMPTY_ITEM_INDEX,
    iUniqueId: 0,
    bId: 0,
    ivalue: 0,
    iDurability: 0,
    iMaxDur: 0,
    iCharges: 0,
    iMaxCharges: 0,
    bExtraSockets: 0,
    iSockets: [0, 0, 0, 0, 0, 0],
    iCraftAffixes: [0, 0, 0, 0, 0],
    bEnchantType: 0,
    bEnchantLevel: 0,
    bField3E: 0,
    bCraftTier: 0,
  };
}

/**
 * Create a Gold pile `PkItem` (`wIndx = 0`, `ivalue = amount`).
 * Note: normal in-game stack cap is 100,000,000; sanitizer clamps > 200,000,000.
 */
export function createGoldPkItem(amount: number, seed?: bigint): PkItem {
  const safeAmount = Math.max(0, Math.min(Math.trunc(amount), 0x7fffffff));
  return {
    wItemVer: CURRENT_ITEM_VER,
    wSaveVer: CURRENT_SAVE_VER,
    iCreateInfo: CREATE_INFO_FLAGS.PLAIN,
    iSeed: seed ?? generateItemSeed(),
    iCreateLvl: 0,
    iMF: 0,
    wIndx: GOLD_ITEM_INDEX,
    iUniqueId: 0,
    bId: 0,
    ivalue: safeAmount,
    iDurability: 0,
    iMaxDur: 0,
    iCharges: 0,
    iMaxCharges: 0,
    bExtraSockets: 0,
    iSockets: [0, 0, 0, 0, 0, 0],
    iCraftAffixes: [-1, -1, -1, -1, -1],
    bEnchantType: 0,
    bEnchantLevel: 0,
    bField3E: 0,
    bCraftTier: 0,
  };
}

/**
 * Configure sockets (`bExtraSockets`) and socketed Gems (`iSockets[0..5]`) on an item.
 *
 * Respects TH4 `RecreateItem` (`0x01E3CFF7..0x01E3D172`) reload rules:
 * - Socketed gems (`0x04D6..0x054D`) ALWAYS persist and apply on ALL rarities up to 6 sockets.
 * - On Normal (`magical === 0`) or Crafted (`iCreateInfo & 0x10`) items (`wItemVer >= 5`),
 *   empty extra sockets persist.
 * - On Magic / Rare / Unique / Set (`magical >= 1` and non-crafted) with `wItemVer >= 5`,
 *   `0x01E3D139` trims empty extra sockets above `max(innate, highest_filled)` on reload.
 */
export function setItemSockets(
  item: PkItem,
  totalSockets: number,
  gemIds: readonly number[] = [],
): SocketSetResult {
  const requestedTotal = Math.max(0, Math.min(MAX_SOCKETS, Math.trunc(totalSockets)));
  const sockets: FixedTuple6 = [0, 0, 0, 0, 0, 0];

  const gemCount = Math.min(gemIds.length, MAX_SOCKETS);
  for (let i = 0; i < gemCount; i++) {
    const gemId = Math.trunc(gemIds[i] ?? 0);
    if (gemId !== 0 && !isGemItemId(gemId)) {
      throw new RangeError(
        `Invalid gem itemId ${gemId} (0x${gemId.toString(16)}) at socket ${i}; expected 0 or 0x04D6..0x054D (1238..1357)`,
      );
    }
    sockets[i] = gemId;
  }

  let highestFilled = 0;
  for (let i = 0; i < MAX_SOCKETS; i++) {
    if (sockets[i] !== 0) {
      highestFilled = i + 1;
    }
  }

  const effectiveTotal = Math.max(requestedTotal, highestFilled);
  item.iSockets = sockets;
  item.bExtraSockets = effectiveTotal;

  const magical = getItemMagical(item);
  const isCrafted = (item.iCreateInfo & CREATE_INFO_FLAGS.CRAFTED) !== 0;
  const trimsEmptyExtra = item.wItemVer >= 5 && magical >= 1 && !isCrafted;
  const emptySocketsMayTrimOnReload = trimsEmptyExtra && effectiveTotal > highestFilled;

  return {
    item,
    totalSockets: effectiveTotal,
    highestFilled,
    bExtraSockets: item.bExtraSockets,
    emptySocketsMayTrimOnReload,
    warning: emptySocketsMayTrimOnReload
      ? `TH4 trims empty extra sockets above max(innate, ${highestFilled}) on Magic/Rare/Unique/Set items (wItemVer >= 5). Fill sockets with gems (0x04D6..0x054D) to guarantee all ${effectiveTotal} sockets persist on reload.`
      : undefined,
  };
}

/**
 * Spawn a Unique or Set `PkItem` (`iCreateInfo = 0x20`, `wIndx = unique.baseIdx`, `iUniqueId = unique.uIdx`).
 * Always sets non-zero `iDurability`/`iMaxDur` from `itemData` for durable gear because
 * `UnPackItem_64B` overwrites durability directly from `PkItemStruct +0x1D/+0x1F`.
 */
export function createUniqueOrSetPkItem(
  unique: UniqueEntry,
  itemData?: ItemDataEntry | null,
  opts: CreateUniqueOptions = {},
): PkItem {
  const identified = opts.identified ?? true;
  // Match `RecreateUnique` (`0x01E363E3`): True Unique (`setId < 0`) -> _iMagical = 2 (bId 0x05);
  // Set item (`setId >= 0`) -> _iMagical = 3 (bId 0x07).
  const defaultMagical = unique.setId >= 0 ? ITEM_MAGICAL.UNIQUE_OR_SET : ITEM_MAGICAL.RARE;
  const magical = opts.magical ?? defaultMagical;

  // Match `GetUniqueItem` (`0x01E36454`), which sets `iCreateInfo |= 0x200` (`0x220`) on repacked Uniques/Sets.
  let createInfo =
    opts.iCreateInfo ?? (CREATE_INFO_FLAGS.UNIQUE_OR_SET | CREATE_INFO_FLAGS.NO_UNIQUE);
  const enchantType = opts.enchantType ?? 0;
  const enchantLevel = opts.enchantLevel ?? 0;
  if (enchantType > 0 || enchantLevel > 0) {
    createInfo |= CREATE_INFO_FLAGS.ENHANCED;
  }

  // Always preserve non-zero durability for durable equipment (rings/amulets may legitimately have 0).
  const inferredMaxDur = itemData
    ? itemData.maxDur > 0
      ? itemData.maxDur
      : itemData.minDur > 0
        ? itemData.minDur
        : itemData.iClass === 1 || (itemData.iClass === 2 && itemData.iLoc !== 5 && itemData.iLoc !== 6)
          ? 100
          : 0
    : 100;

  const iMaxDur = opts.iMaxDur ?? inferredMaxDur;
  const iDurability = opts.iDurability ?? iMaxDur;

  const item: PkItem = {
    wItemVer: opts.wItemVer ?? CURRENT_ITEM_VER,
    wSaveVer: opts.wSaveVer ?? CURRENT_SAVE_VER,
    iCreateInfo: createInfo >>> 0,
    iSeed: opts.iSeed ?? generateItemSeed(),
    iCreateLvl: opts.forceCreateLvl
      ? Math.max(opts.iCreateLvl ?? 1, 1)
      : Math.max(opts.iCreateLvl ?? 1, unique.minLvl, 1),
    iMF: opts.iMF ?? 0,
    wIndx: unique.baseIdx,
    iUniqueId: unique.uIdx,
    bId: encodeBId(magical, identified),
    ivalue: opts.ivalue ?? (unique.value || itemData?.value || 0),
    iDurability,
    iMaxDur,
    iCharges: opts.iCharges ?? 0,
    iMaxCharges: opts.iMaxCharges ?? 0,
    bExtraSockets: 0,
    iSockets: [0, 0, 0, 0, 0, 0],
    iCraftAffixes: [-1, -1, -1, -1, -1],
    bEnchantType: enchantType & 0xff,
    bEnchantLevel: enchantLevel & 0xff,
    bField3E: 0,
    bCraftTier: 0,
  };

  if (opts.totalSockets !== undefined || (opts.gemIds && opts.gemIds.length > 0)) {
    const targetSockets = opts.totalSockets ?? opts.gemIds?.length ?? 0;
    setItemSockets(item, targetSockets, opts.gemIds ?? []);
  }

  return item;
}

/**
 * Spawn any Base Gear, Consumable, Gem (`1238..1357`), or Sigil (`2504..2508`).
 * - **Gem**: plain `iCreateInfo = 0x10000`, `wIndx = gem.itemId`, `bId = 0x01` (identified normal).
 * - **Sigil**: Rare Sigil by default (`iCreateInfo = 0x84` = `FORCE_RARE | BOSS_TIER`, `iMF = 6500`, `bId = (2 << 1) | identified`).
 * - **Base / Gear / Consumable**: supports `'normal'`, `'magic'`, `'rare'`, `'crafted'` with proper durability & optional sockets.
 */
export function createBaseOrGemOrSigilPkItem(
  itemData: ItemDataEntry,
  opts: CreateBaseItemOptions = {},
): PkItem {
  const identified = opts.identified ?? true;
  const isGem = isGemItemId(itemData.id);
  // Note: Rings (iLoc === 5) also use iMiscId === 0x19; Sigils have id 2504..2508 or iLoc === 7.
  const isSigil =
    isSigilItemId(itemData.id) || (itemData.iMiscId === SIGIL_MISC_ID && itemData.iLoc === 7);

  let createInfo: number;
  let magical: number;
  let iMF: number;
  let iCreateLvl: number;
  let craftAffixes: FixedTuple5 = [-1, -1, -1, -1, -1];
  let craftTier = 0;

  if (isGem) {
    createInfo = opts.iCreateInfo ?? CREATE_INFO_FLAGS.EXACT_PLAIN;
    magical = opts.magical ?? ITEM_MAGICAL.NORMAL;
    iMF = opts.iMF ?? 0;
    iCreateLvl = opts.iCreateLvl ?? Math.max(itemData.qlvl, 1);
  } else if (isSigil) {
    const sigilQuality = opts.quality ?? 'rare';
    if (sigilQuality === 'rare') {
      createInfo = opts.iCreateInfo ?? (CREATE_INFO_FLAGS.FORCE_RARE | CREATE_INFO_FLAGS.BOSS_TIER); // 0x84
      magical = opts.magical ?? ITEM_MAGICAL.RARE;
      iMF = opts.iMF ?? 6500;
    } else if (sigilQuality === 'magic') {
      createInfo = opts.iCreateInfo ?? CREATE_INFO_FLAGS.ONLY_GOOD; // 0x40
      magical = opts.magical ?? ITEM_MAGICAL.MAGIC;
      iMF = opts.iMF ?? 0;
    } else {
      createInfo = opts.iCreateInfo ?? CREATE_INFO_FLAGS.EXACT_PLAIN;
      magical = opts.magical ?? ITEM_MAGICAL.NORMAL;
      iMF = opts.iMF ?? 0;
    }
    iCreateLvl = opts.iCreateLvl ?? Math.max(itemData.qlvl, 1);
  } else {
    const quality = opts.quality ?? 'normal';
    switch (quality) {
      case 'magic':
        createInfo = opts.iCreateInfo ?? CREATE_INFO_FLAGS.ONLY_GOOD; // 0x40
        magical = opts.magical ?? ITEM_MAGICAL.MAGIC;
        break;
      case 'rare':
        createInfo = opts.iCreateInfo ?? (CREATE_INFO_FLAGS.ONLY_GOOD | CREATE_INFO_FLAGS.FORCE_RARE); // 0x44
        magical = opts.magical ?? ITEM_MAGICAL.RARE;
        break;
      case 'crafted':
        createInfo = opts.iCreateInfo ?? CREATE_INFO_FLAGS.CRAFTED; // 0x10
        magical = opts.magical ?? ITEM_MAGICAL.NORMAL;
        if (opts.craftAffixes) {
          craftAffixes = [
            opts.craftAffixes[0] ?? -1,
            opts.craftAffixes[1] ?? -1,
            opts.craftAffixes[2] ?? -1,
            opts.craftAffixes[3] ?? -1,
            opts.craftAffixes[4] ?? -1,
          ];
        }
        craftTier = Math.max(0, Math.min(MAX_CRAFT_TIER, Math.trunc(opts.craftTier ?? 0)));
        break;
      case 'normal':
      default:
        createInfo = opts.iCreateInfo ?? CREATE_INFO_FLAGS.EXACT_PLAIN; // 0x10000
        magical = opts.magical ?? ITEM_MAGICAL.NORMAL;
        break;
    }
    iMF = opts.iMF ?? 0;
    iCreateLvl = opts.iCreateLvl ?? Math.max(itemData.qlvl, 1);
  }

  const enchantType = opts.enchantType ?? 0;
  const enchantLevel = opts.enchantLevel ?? 0;
  if (enchantType > 0 || enchantLevel > 0) {
    createInfo |= CREATE_INFO_FLAGS.ENHANCED;
  }

  const inferredMaxDur =
    isGem || isSigil
      ? 0
      : itemData.maxDur > 0
        ? itemData.maxDur
        : itemData.minDur > 0
          ? itemData.minDur
          : 0;

  const iMaxDur = opts.iMaxDur ?? inferredMaxDur;
  const iDurability = opts.iDurability ?? iMaxDur;

  const item: PkItem = {
    wItemVer: opts.wItemVer ?? CURRENT_ITEM_VER,
    wSaveVer: opts.wSaveVer ?? CURRENT_SAVE_VER,
    iCreateInfo: createInfo >>> 0,
    iSeed: opts.iSeed ?? generateItemSeed(),
    iCreateLvl,
    iMF,
    wIndx: itemData.id,
    iUniqueId: 0,
    bId: encodeBId(magical, identified),
    ivalue: opts.ivalue ?? itemData.value ?? 0,
    iDurability,
    iMaxDur,
    iCharges: opts.iCharges ?? 0,
    iMaxCharges: opts.iMaxCharges ?? 0,
    bExtraSockets: 0,
    iSockets: [0, 0, 0, 0, 0, 0],
    iCraftAffixes: craftAffixes,
    bEnchantType: enchantType & 0xff,
    bEnchantLevel: enchantLevel & 0xff,
    bField3E: 0,
    bCraftTier: craftTier & 0xff,
  };

  if (opts.totalSockets !== undefined || (opts.gemIds && opts.gemIds.length > 0)) {
    const targetSockets = opts.totalSockets ?? opts.gemIds?.length ?? 0;
    setItemSockets(item, targetSockets, opts.gemIds ?? []);
  }

  return item;
}

/** Convenience helper to spawn a Gem `PkItem` directly from a `GemEntry`. */
export function createGemPkItem(gem: GemEntry, opts: Omit<CreateBaseItemOptions, 'quality'> = {}): PkItem {
  if (!isGemItemId(gem.itemId)) {
    throw new RangeError(`Invalid gem itemId ${gem.itemId}; expected 1238..1357`);
  }
  const identified = opts.identified ?? true;
  return {
    wItemVer: opts.wItemVer ?? CURRENT_ITEM_VER,
    wSaveVer: opts.wSaveVer ?? CURRENT_SAVE_VER,
    iCreateInfo: opts.iCreateInfo ?? CREATE_INFO_FLAGS.EXACT_PLAIN,
    iSeed: opts.iSeed ?? generateItemSeed(),
    iCreateLvl: opts.iCreateLvl ?? Math.max(gem.grade, 1),
    iMF: opts.iMF ?? 0,
    wIndx: gem.itemId,
    iUniqueId: 0,
    bId: encodeBId(opts.magical ?? ITEM_MAGICAL.NORMAL, identified),
    ivalue: opts.ivalue ?? 0,
    iDurability: 0,
    iMaxDur: 0,
    iCharges: 0,
    iMaxCharges: 0,
    bExtraSockets: 0,
    iSockets: [0, 0, 0, 0, 0, 0],
    iCraftAffixes: [-1, -1, -1, -1, -1],
    bEnchantType: 0,
    bEnchantLevel: 0,
    bField3E: 0,
    bCraftTier: 0,
  };
}
