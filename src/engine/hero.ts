/**
 * `PkPlayerStruct` (`sphero` / `mphero` / `clhero` / `cphero` / etc.) binary parser & serializer
 * for Diablo: The Hell 4 (v0.872, `0x2E29` = 11,817 bytes, Save Version 31 / `0x1F`).
 *
 * Verified bit-exact against `PackPlayer` (`0x01FE2A2D`), `UnPackPlayer_V26` (`0x01FE2107`),
 * `GetSubclassId` (`0x01E3166F`), and `InvBody` UI table (`0x01C252FB..0x01C257A6`).
 */

import type { FixedTuple4, HeroData, PkItem } from '../types/save';
import { clonePkItem, createEmptyPkItem, parsePkItem, PKITEM_SIZE, serializePkItem } from './pkitem';

export const HERO_MAGIC = '4LEH';
export const HERO_MAGIC_U32_LE = 0x48454c34; // '4LEH' in ASCII bytes [0x34, 0x4C, 0x45, 0x48]
export const HERO_SIZE_V31 = 0x2e29; // 11,817 bytes
export const HERO_SIZE_V26_MIN = 0x2e16; // 11,798 bytes (pre-masteries)
export const HERO_SIZE_PRE_V28 = 0x2e25; // 11,813 bytes (pre-monstersKilled)
export const HERO_VERSION_CURRENT = 31; // 0x1F

export const INVBODY_COUNT = 17;
export const INVLIST_COUNT = 70;
export const SPDLIST_COUNT = 8;
export const SIGILLIST_COUNT = 70;
export const SPELL_COUNT = 128;
export const PERK_COUNT = 800;
export const MASTERY_COUNT = 15;
export const HERO_NAME_BYTES = 32;

export interface InvBodySlotMeta {
  readonly slot: number;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly iLoc: number;
}

/** Exact `InvBody[0..16]` equipment slot metadata emulated from `0x01C252FB..0x01C257A6`. */
export const INVBODY_SLOTS: readonly InvBodySlotMeta[] = [
  { slot: 0, name: 'Head', x: 133, y: 2, w: 2, h: 2, iLoc: 4 },
  { slot: 1, name: 'Left Ring 1', x: 90, y: 150, w: 1, h: 1, iLoc: 5 },
  { slot: 2, name: 'Right Ring 1', x: 203, y: 150, w: 1, h: 1, iLoc: 5 },
  { slot: 3, name: 'Right Amulet', x: 205, y: 32, w: 1, h: 1, iLoc: 6 },
  { slot: 4, name: 'Left Hand', x: 18, y: 33, w: 2, h: 4, iLoc: 1 },
  { slot: 5, name: 'Right Hand', x: 249, y: 33, w: 2, h: 4, iLoc: 1 },
  { slot: 6, name: 'Chest', x: 133, y: 76, w: 2, h: 3, iLoc: 3 },
  { slot: 7, name: 'Belt', x: 133, y: 166, w: 2, h: 1, iLoc: 9 },
  { slot: 8, name: 'Gloves', x: 18, y: 148, w: 2, h: 2, iLoc: 10 },
  { slot: 9, name: 'Boots', x: 249, y: 148, w: 2, h: 2, iLoc: 11 },
  { slot: 10, name: 'Left Ring 2', x: 90, y: 182, w: 1, h: 1, iLoc: 5 },
  { slot: 11, name: 'Left Ring 3', x: 90, y: 118, w: 1, h: 1, iLoc: 5 },
  { slot: 12, name: 'Left Ring 4', x: 90, y: 86, w: 1, h: 1, iLoc: 5 },
  { slot: 13, name: 'Right Ring 2', x: 203, y: 182, w: 1, h: 1, iLoc: 5 },
  { slot: 14, name: 'Right Ring 3', x: 203, y: 118, w: 1, h: 1, iLoc: 5 },
  { slot: 15, name: 'Right Ring 4', x: 203, y: 86, w: 1, h: 1, iLoc: 5 },
  { slot: 16, name: 'Left Amulet', x: 92, y: 32, w: 1, h: 1, iLoc: 6 },
];

export const MASTERY_NAMES: readonly string[] = [
  'armor',
  'damage',
  'accuracy',
  'resistance',
  'life',
  'mana',
  'gold find',
  'stun thr',
  'dfe',
  'life regen',
  'mana regen',
  'melee res.',
  'arrow res.',
  'xp gain',
  'all stats',
];

export const GAME_MODE_NAMES: readonly string[] = [
  'Normal',
  'Hardcore',
  'Ironman',
  'Nightmare',
  'Easy',
  'Survival',
  'Hard',
  'Speedrun',
  'Coliseum',
  'Classic',
  'Outbreak',
  'Dark Campaign',
  'Frozen Hell',
  'Dungeon Defense',
  'Monster Clickers',
  'FPS',
];

export interface SubclassMapping {
  readonly id: number;
  readonly name: string;
  readonly pClass: number;
  readonly pSubClass1: number;
  readonly pSubClass2: number;
}

/**
 * Exact 31-entry `GetSubclassId(pClass, sub1, sub2)` table verified at `0x01E3166F`.
 */
export const SUBCLASS_MAPPINGS: readonly SubclassMapping[] = [
  // 0 Warrior
  { id: 0, name: 'Warrior', pClass: 0, pSubClass1: 0, pSubClass2: 0 },
  { id: 1, name: 'Inquisitor', pClass: 0, pSubClass1: 1, pSubClass2: 0 },
  { id: 2, name: 'Guardian', pClass: 0, pSubClass1: 2, pSubClass2: 0 },
  { id: 3, name: 'Templar', pClass: 0, pSubClass1: 3, pSubClass2: 0 },
  // 1 Archer
  { id: 4, name: 'Archer', pClass: 1, pSubClass1: 0, pSubClass2: 0 },
  { id: 5, name: 'Scout', pClass: 1, pSubClass1: 1, pSubClass2: 0 },
  { id: 6, name: 'Sharpshooter', pClass: 1, pSubClass1: 2, pSubClass2: 0 },
  { id: 7, name: 'Trapper', pClass: 1, pSubClass1: 3, pSubClass2: 0 },
  // 2 Mage
  { id: 8, name: 'Mage', pClass: 2, pSubClass1: 0, pSubClass2: 0 },
  { id: 9, name: 'Elementalist', pClass: 2, pSubClass1: 1, pSubClass2: 0 },
  { id: 10, name: 'Demonologist', pClass: 2, pSubClass1: 2, pSubClass2: 0 },
  { id: 11, name: 'Necromancer', pClass: 2, pSubClass1: 2, pSubClass2: 1 },
  { id: 12, name: 'Beastmaster', pClass: 2, pSubClass1: 2, pSubClass2: 2 },
  { id: 13, name: 'Warlock', pClass: 2, pSubClass1: 3, pSubClass2: 0 },
  // 3 Monk
  { id: 14, name: 'Monk', pClass: 3, pSubClass1: 0, pSubClass2: 0 },
  { id: 15, name: 'Kensei', pClass: 3, pSubClass1: 1, pSubClass2: 0 },
  { id: 16, name: 'Shugoki', pClass: 3, pSubClass1: 2, pSubClass2: 0 },
  { id: 17, name: 'Shinobi', pClass: 3, pSubClass1: 3, pSubClass2: 0 },
  // 4 Rogue
  { id: 18, name: 'Rogue', pClass: 4, pSubClass1: 0, pSubClass2: 0 },
  { id: 19, name: 'Assassin', pClass: 4, pSubClass1: 1, pSubClass2: 0 },
  { id: 20, name: 'Iron maiden', pClass: 4, pSubClass1: 2, pSubClass2: 0 },
  { id: 21, name: 'Bombardier', pClass: 4, pSubClass1: 3, pSubClass2: 0 },
  { id: 22, name: 'Gladiatrix', pClass: 4, pSubClass1: 4, pSubClass2: 0 },
  // 5 Savage
  { id: 23, name: 'Savage', pClass: 5, pSubClass1: 0, pSubClass2: 0 },
  { id: 24, name: 'Berserker', pClass: 5, pSubClass1: 1, pSubClass2: 0 },
  { id: 25, name: 'Executioner', pClass: 5, pSubClass1: 2, pSubClass2: 0 },
  { id: 26, name: 'Thraex', pClass: 5, pSubClass1: 3, pSubClass2: 0 },
  { id: 27, name: 'Murmillo', pClass: 5, pSubClass1: 3, pSubClass2: 1 },
  { id: 28, name: 'Dimachaerus', pClass: 5, pSubClass1: 3, pSubClass2: 2 },
  { id: 29, name: 'Secutor', pClass: 5, pSubClass1: 3, pSubClass2: 3 },
  { id: 30, name: 'Druid', pClass: 5, pSubClass1: 4, pSubClass2: 0 },
];

const SUBCLASS_BY_TRIPLE = new Map<string, SubclassMapping>(
  SUBCLASS_MAPPINGS.map((m) => [`${m.pClass}:${m.pSubClass1}:${m.pSubClass2}`, m]),
);

const SUBCLASS_BY_ID = new Map<number, SubclassMapping>(
  SUBCLASS_MAPPINGS.map((m) => [m.id, m]),
);

/** Map `(pClass, pSubClass1, pSubClass2)` to composite subclass ID (`0..30`). Defaults to base class if unknown. */
export function getCompositeSubclassId(pClass: number, pSubClass1: number, pSubClass2: number): number {
  const exact = SUBCLASS_BY_TRIPLE.get(`${pClass}:${pSubClass1}:${pSubClass2}`);
  if (exact) {
    return exact.id;
  }
  const base = SUBCLASS_BY_TRIPLE.get(`${pClass}:0:0`);
  return base ? base.id : 0;
}

/** Map composite subclass ID (`0..30`) back to `{ pClass, pSubClass1, pSubClass2 }`. */
export function getSubclassTriple(compositeId: number): SubclassMapping {
  return SUBCLASS_BY_ID.get(compositeId) ?? SUBCLASS_MAPPINGS[0]!;
}

/** Convert fixed-point `HP << 6` / `Mana << 6` to display units. */
export function fixedPointToDisplay(raw: number): number {
  return raw / 64;
}

/** Convert display HP/Mana units to fixed-point `val << 6`. */
export function displayToFixedPoint(display: number): number {
  return Math.round(display * 64);
}

/** Decode a NUL-terminated Latin-1 string from a byte slice. */
export function readFixedLatin1String(bytes: Uint8Array, offset: number, maxLen: number): string {
  let end = 0;
  while (end < maxLen && bytes[offset + end] !== 0) {
    end++;
  }
  let result = '';
  for (let i = 0; i < end; i++) {
    result += String.fromCharCode(bytes[offset + i]!);
  }
  return result;
}

/** Write a NUL-terminated, zero-padded Latin-1 string into `out[offset .. offset + maxLen - 1]`. */
export function writeFixedLatin1String(
  out: Uint8Array,
  offset: number,
  maxLen: number,
  value: string,
): void {
  out.fill(0, offset, offset + maxLen);
  const limit = Math.min(value.length, maxLen - 1);
  for (let i = 0; i < limit; i++) {
    out[offset + i] = value.charCodeAt(i) & 0xff;
  }
}

/**
 * Parse a `PkPlayerStruct` (`0x2E29` = 11,817B in v0.872; tolerates v26+ `>= 0x2E16`).
 * Clones the full input buffer into `hero.rawBuffer` so all padding/untouched bytes
 * round-trip 100% bit-exact.
 */
export function parseHero(bytes: Uint8Array): HeroData {
  if (bytes.byteLength < HERO_SIZE_V26_MIN) {
    throw new RangeError(
      `parseHero: buffer too small (${bytes.byteLength} B); expected at least ${HERO_SIZE_V26_MIN} B (v31 = ${HERO_SIZE_V31} B)`,
    );
  }

  const rawBuffer = bytes.slice();
  const view = new DataView(rawBuffer.buffer, rawBuffer.byteOffset, rawBuffer.byteLength);

  const magicU32 = view.getUint32(0x0000, true);
  if (magicU32 !== HERO_MAGIC_U32_LE) {
    const got = readFixedLatin1String(rawBuffer, 0, 4);
    throw new Error(`parseHero: bad magic "${got}" (0x${magicU32.toString(16)}), expected "${HERO_MAGIC}"`);
  }

  const version = view.getUint32(0x0004, true);
  const destAction = view.getUint8(0x0008);
  const pad09 = view.getUint8(0x0009);
  const destParam1 = view.getInt16(0x000a, true);
  const destParam2 = view.getInt16(0x000c, true);
  const plrlevel = view.getInt16(0x000e, true);
  const px = view.getInt16(0x0010, true);
  const py = view.getInt16(0x0012, true);
  const targx = view.getInt16(0x0014, true);
  const targy = view.getInt16(0x0016, true);
  const name = readFixedLatin1String(rawBuffer, 0x0018, HERO_NAME_BYTES);

  const pClass = view.getUint8(0x0038);
  const pSubClass1 = view.getUint8(0x0039);
  const pSubClass2 = view.getUint8(0x003a);

  const baseStr = view.getInt16(0x003b, true);
  const baseMag = view.getInt16(0x003d, true);
  const baseDex = view.getInt16(0x003f, true);
  const baseVit = view.getInt16(0x0041, true);
  const level = view.getInt16(0x0043, true);
  const statPts = view.getInt16(0x0045, true);

  const experience = view.getBigUint64(0x0047, true);
  const gold = view.getUint32(0x004f, true);
  const hpBase = view.getInt32(0x0053, true);
  const maxHpBase = view.getInt32(0x0057, true);
  const manaBase = view.getInt32(0x005b, true);
  const maxManaBase = view.getInt32(0x005f, true);

  const spellLevels = new Array<number>(SPELL_COUNT);
  for (let i = 0; i < SPELL_COUNT; i++) {
    spellLevels[i] = rawBuffer[0x0063 + i]!;
  }
  const memSpells = view.getBigUint64(0x00e3, true);

  const invBody: PkItem[] = new Array<PkItem>(INVBODY_COUNT);
  for (let i = 0; i < INVBODY_COUNT; i++) {
    invBody[i] = parsePkItem(view, 0x00f3 + i * PKITEM_SIZE);
  }

  const invList: PkItem[] = new Array<PkItem>(INVLIST_COUNT);
  for (let i = 0; i < INVLIST_COUNT; i++) {
    invList[i] = parsePkItem(view, 0x0533 + i * PKITEM_SIZE);
  }

  const invGrid = new Array<number>(INVLIST_COUNT);
  for (let i = 0; i < INVLIST_COUNT; i++) {
    invGrid[i] = view.getInt8(0x16b3 + i);
  }
  const numInv = view.getUint8(0x16f9);

  const spdList: PkItem[] = new Array<PkItem>(SPDLIST_COUNT);
  for (let i = 0; i < SPDLIST_COUNT; i++) {
    spdList[i] = parsePkItem(view, 0x16fa + i * PKITEM_SIZE);
  }

  const sigilList: PkItem[] = new Array<PkItem>(SIGILLIST_COUNT);
  for (let i = 0; i < SIGILLIST_COUNT; i++) {
    sigilList[i] = parsePkItem(view, 0x18fa + i * PKITEM_SIZE);
  }

  const sigilGrid = new Array<number>(SIGILLIST_COUNT);
  for (let i = 0; i < SIGILLIST_COUNT; i++) {
    sigilGrid[i] = view.getInt8(0x2a7a + i);
  }
  const numSigils = view.getUint8(0x2ac0);

  const runStateFlag = view.getUint8(0x2ac1);
  const field6d = view.getUint8(0x2ac2);
  const combatCounter = view.getUint16(0x2ac3, true);
  const synergySlots: FixedTuple4 = [
    view.getUint8(0x2ac5),
    view.getUint8(0x2ac6),
    view.getUint8(0x2ac7),
    view.getUint8(0x2ac8),
  ];

  const highestDiffCompleted = view.getInt32(0x2acd, true);
  const currentDiff = view.getInt32(0x2ad1, true);
  const vendorUpgradeLvl = view.getUint8(0x2ad5);

  const perks = new Array<number>(PERK_COUNT);
  for (let i = 0; i < PERK_COUNT; i++) {
    perks[i] = view.getInt8(0x2add + i);
  }

  const gcTraitsMask = view.getBigUint64(0x2dfd, true);
  const worldSeed = view.getUint32(0x2e0d, true);
  const gameMode = view.getUint8(0x2e15);

  const masteries = new Array<number>(MASTERY_COUNT).fill(0);
  if (rawBuffer.byteLength >= HERO_SIZE_PRE_V28) {
    for (let i = 0; i < MASTERY_COUNT; i++) {
      masteries[i] = rawBuffer[0x2e16 + i]!;
    }
  }

  const monstersKilled =
    rawBuffer.byteLength >= HERO_SIZE_V31 ? view.getUint32(0x2e25, true) : 0;

  return {
    magic: HERO_MAGIC,
    version,
    destAction,
    pad09,
    destParam1,
    destParam2,
    plrlevel,
    px,
    py,
    targx,
    targy,
    name,
    pClass,
    pSubClass1,
    pSubClass2,
    baseStr,
    baseMag,
    baseDex,
    baseVit,
    level,
    statPts,
    experience,
    gold,
    hpBase,
    maxHpBase,
    manaBase,
    maxManaBase,
    spellLevels,
    memSpells,
    invBody,
    invList,
    invGrid,
    numInv,
    spdList,
    sigilList,
    sigilGrid,
    numSigils,
    runStateFlag,
    field6d,
    combatCounter,
    synergySlots,
    highestDiffCompleted,
    currentDiff,
    vendorUpgradeLvl,
    perks,
    gcTraitsMask,
    worldSeed,
    gameMode,
    masteries,
    monstersKilled,
    rawBuffer,
  };
}

/**
 * Serialize a `HeroData` back to an exact `PkPlayerStruct` byte buffer (`0x2E29` = 11,817B for v31).
 * Starts from a clone of `hero.rawBuffer` so all untouched/padding regions and unchanged name tail
 * bytes survive 100% bit-exact.
 */
export function serializeHero(hero: HeroData): Uint8Array {
  const out =
    hero.rawBuffer && hero.rawBuffer.byteLength >= HERO_SIZE_V26_MIN
      ? hero.rawBuffer.slice()
      : new Uint8Array(HERO_SIZE_V31);

  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);

  // Magic & Version
  view.setUint32(0x0000, HERO_MAGIC_U32_LE, true);
  view.setUint32(0x0004, hero.version >>> 0, true);
  view.setUint8(0x0008, hero.destAction & 0xff);
  view.setUint8(0x0009, hero.pad09 & 0xff);
  view.setInt16(0x000a, hero.destParam1, true);
  view.setInt16(0x000c, hero.destParam2, true);
  view.setInt16(0x000e, hero.plrlevel, true);
  view.setInt16(0x0010, hero.px, true);
  view.setInt16(0x0012, hero.py, true);
  view.setInt16(0x0014, hero.targx, true);
  view.setInt16(0x0016, hero.targy, true);

  // Preserve raw post-NUL name bytes if hero.name was not modified
  const existingName = readFixedLatin1String(out, 0x0018, HERO_NAME_BYTES);
  if (existingName !== hero.name) {
    writeFixedLatin1String(out, 0x0018, HERO_NAME_BYTES, hero.name);
  }

  view.setUint8(0x0038, hero.pClass & 0xff);
  view.setUint8(0x0039, hero.pSubClass1 & 0xff);
  view.setUint8(0x003a, hero.pSubClass2 & 0xff);

  view.setInt16(0x003b, hero.baseStr, true);
  view.setInt16(0x003d, hero.baseMag, true);
  view.setInt16(0x003f, hero.baseDex, true);
  view.setInt16(0x0041, hero.baseVit, true);
  view.setInt16(0x0043, hero.level, true);
  view.setInt16(0x0045, hero.statPts, true);

  view.setBigUint64(0x0047, BigInt.asUintN(64, hero.experience), true);
  view.setUint32(0x004f, hero.gold >>> 0, true);
  view.setInt32(0x0053, hero.hpBase | 0, true);
  view.setInt32(0x0057, hero.maxHpBase | 0, true);
  view.setInt32(0x005b, hero.manaBase | 0, true);
  view.setInt32(0x005f, hero.maxManaBase | 0, true);

  for (let i = 0; i < SPELL_COUNT; i++) {
    out[0x0063 + i] = (hero.spellLevels[i] ?? 0) & 0xff;
  }
  view.setBigUint64(0x00e3, BigInt.asUintN(64, hero.memSpells), true);

  const emptyItem = createEmptyPkItem();

  for (let i = 0; i < INVBODY_COUNT; i++) {
    serializePkItem(hero.invBody[i] ?? emptyItem, out, 0x00f3 + i * PKITEM_SIZE);
  }
  for (let i = 0; i < INVLIST_COUNT; i++) {
    serializePkItem(hero.invList[i] ?? emptyItem, out, 0x0533 + i * PKITEM_SIZE);
  }
  for (let i = 0; i < INVLIST_COUNT; i++) {
    view.setInt8(0x16b3 + i, hero.invGrid[i] ?? 0);
  }
  view.setUint8(0x16f9, hero.numInv & 0xff);

  for (let i = 0; i < SPDLIST_COUNT; i++) {
    serializePkItem(hero.spdList[i] ?? emptyItem, out, 0x16fa + i * PKITEM_SIZE);
  }
  for (let i = 0; i < SIGILLIST_COUNT; i++) {
    serializePkItem(hero.sigilList[i] ?? emptyItem, out, 0x18fa + i * PKITEM_SIZE);
  }
  for (let i = 0; i < SIGILLIST_COUNT; i++) {
    view.setInt8(0x2a7a + i, hero.sigilGrid[i] ?? 0);
  }
  view.setUint8(0x2ac0, hero.numSigils & 0xff);

  view.setUint8(0x2ac1, hero.runStateFlag & 0xff);
  view.setUint8(0x2ac2, hero.field6d & 0xff);
  view.setUint16(0x2ac3, hero.combatCounter & 0xffff, true);
  for (let i = 0; i < 4; i++) {
    view.setUint8(0x2ac5 + i, (hero.synergySlots[i] ?? 0) & 0xff);
  }

  view.setInt32(0x2acd, hero.highestDiffCompleted | 0, true);
  view.setInt32(0x2ad1, hero.currentDiff | 0, true);
  view.setUint8(0x2ad5, hero.vendorUpgradeLvl & 0xff);

  for (let i = 0; i < PERK_COUNT; i++) {
    view.setInt8(0x2add + i, hero.perks[i] ?? 0);
  }

  view.setBigUint64(0x2dfd, BigInt.asUintN(64, hero.gcTraitsMask), true);
  view.setUint32(0x2e0d, hero.worldSeed >>> 0, true);
  view.setUint8(0x2e15, hero.gameMode & 0xff);

  if (out.byteLength >= HERO_SIZE_PRE_V28) {
    for (let i = 0; i < MASTERY_COUNT; i++) {
      out[0x2e16 + i] = (hero.masteries[i] ?? 0) & 0xff;
    }
  }
  if (out.byteLength >= HERO_SIZE_V31) {
    view.setUint32(0x2e25, hero.monstersKilled >>> 0, true);
  }

  return out;
}

/** Deep-clone a `HeroData` object (safe for immutable React state updates and undo stacks). */
export function cloneHero(hero: HeroData): HeroData {
  return {
    ...hero,
    spellLevels: [...hero.spellLevels],
    invBody: hero.invBody.map(clonePkItem),
    invList: hero.invList.map(clonePkItem),
    invGrid: [...hero.invGrid],
    spdList: hero.spdList.map(clonePkItem),
    sigilList: hero.sigilList.map(clonePkItem),
    sigilGrid: [...hero.sigilGrid],
    synergySlots: [...hero.synergySlots] as FixedTuple4,
    perks: [...hero.perks],
    masteries: [...hero.masteries],
    rawBuffer: hero.rawBuffer.slice(),
  };
}
