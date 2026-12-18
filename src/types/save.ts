/**
 * Binary save-file model interfaces for Diablo: The Hell 4 (v0.869, Save Version 31 / 0x1F).
 *
 * All layouts strictly follow the verified static RE specifications:
 *   - `PkPlayerStruct`: `0x2E29` (11,817 bytes), LE
 *   - `PkItemStruct`: `0x40` (64 bytes), LE
 *   - `trans` (Personal Stash): BE32 magic/ver/count + LE `int16[50]` (`10x5`) + `N*64B`
 *   - `spstash`/`mpstash`/etc. (Shared Stash): BE32 magic/ver + 100 pages of BE32 count + LE `int16[130]` (`10x13`) + `N*64B`
 *   - `additionalherodata`: `0x200` (512 bytes)
 *   - `wpnswp`: `0x100` (256 bytes = 4 * 64B)
 *   - `spellhotkeys`: `0xC0` (192 bytes)
 */

import type { MpqUnknownEntry } from '../engine/mpq';

export type FixedTuple6 = [number, number, number, number, number, number];
export type FixedTuple5 = [number, number, number, number, number];
export type FixedTuple4 = [number, number, number, number];

/**
 * Exact 64-byte (`0x40`) `PkItemStruct` (used for save versions >= 0x16; current v0.869 = 0x1F).
 */
export interface PkItem {
  /** +0x00 u16: Item format version (`7` native in v0.869; `>= 5` current socket rules) */
  wItemVer: number;
  /** +0x02 u16: Save version (0x1F = 31) */
  wSaveVer: number;
  /** +0x04 u32: Creation flags bitmask (`0x02`=Enhanced, `0x04`=forceRare, `0x10`=Crafted, `0x20`=Unique/Set, `0x40`=onlygood, `0x80`=bossTier, `0x10000`=plain) */
  iCreateInfo: number;
  /** +0x08 i64: RNG seed (int32 sign-extended via `cdq`) */
  iSeed: bigint;
  /** +0x10 i16: Item creation / drop level (`ilvl`) */
  iCreateLvl: number;
  /** +0x12 i16: Magic Find snapshot at drop time */
  iMF: number;
  /** +0x14 u16: `ItemData` base index (0..2894); `0xFFFF` = empty slot */
  wIndx: number;
  /** +0x16 i16: `UniqueList` index (0..4925) when `iCreateInfo & 0x20`; 0 or -1 otherwise */
  iUniqueId: number;
  /** +0x18 u8: Bit 0 = identified; bits 1..7 (`bId >> 1`) = `_iMagical` (0=Normal, 1=Magic, 2=Rare, 3=Unique/Set) */
  bId: number;
  /** +0x19 i32: Gold pile amount (when `wIndx === 0`) or item value */
  ivalue: number;
  /** +0x1D u16: Current durability (overwritten directly on UnPackItem!) */
  iDurability: number;
  /** +0x1F u16: Max durability (overwritten directly on UnPackItem!) */
  iMaxDur: number;
  /** +0x21 u16: Current charges */
  iCharges: number;
  /** +0x23 u16: Max charges */
  iMaxCharges: number;
  /** +0x25 u8: Extra sockets added (0..6) */
  bExtraSockets: number;
  /** +0x26 u16[6]: Socketed gem `ItemData` indices (`0x0000` = empty, `0x04D6..0x054D` = Gem I-X) */
  iSockets: FixedTuple6;
  /** +0x32 i16[5]: Crafted affix indices into `CraftAffixTable` (`-1` = unused) */
  iCraftAffixes: FixedTuple5;
  /** +0x3C u8: Item enhancement/temper type (`iCreateInfo & 0x02`) */
  bEnchantType: number;
  /** +0x3D u8: Item enhancement/temper level */
  bEnchantLevel: number;
  /** +0x3E u8: Craft tier (`<= 8`, read at `UnPackItem_64B` `0x01FE007A` -> `RecreateItem` `0x01E3CD74`) */
  bCraftTier: number;
  /** +0x3F u8: Reserved/unused trailing byte (preserved bit-exact; property name retained for API compatibility) */
  bField3E: number;
  /** Original 64-byte raw backup for lossless untouched round-trip */
  rawBytes?: Uint8Array;
}

/**
 * Exact `PkPlayerStruct` (`0x2E29` = 11,817 bytes in v0.869, save version 31).
 */
export interface HeroData {
  /** +0x0000 char[4]: `'4LEH'` (`0x48454C34` LE) */
  magic: string;
  /** +0x0004 u32: Save version (31 / `0x1F`) */
  version: number;
  /** +0x0008 u8: `destAction` (`0xFF` = none) */
  destAction: number;
  /** +0x0009 u8: padding byte */
  pad09: number;
  /** +0x000A i16 */
  destParam1: number;
  /** +0x000C i16 */
  destParam2: number;
  /** +0x000E i16: Current dungeon level (`0` = Town) */
  plrlevel: number;
  /** +0x0010 i16: Tile X */
  px: number;
  /** +0x0012 i16: Tile Y */
  py: number;
  /** +0x0014 i16: Target X */
  targx: number;
  /** +0x0016 i16: Target Y */
  targy: number;
  /** +0x0018 char[32]: NUL-terminated hero name (max 31 chars) */
  name: string;
  /** +0x0038 u8: Base class (0..5) */
  pClass: number;
  /** +0x0039 u8: Subclass index 1 */
  pSubClass1: number;
  /** +0x003A u8: Subclass index 2 */
  pSubClass2: number;
  /** +0x003B i16: Base Strength */
  baseStr: number;
  /** +0x003D i16: Base Magic */
  baseMag: number;
  /** +0x003F i16: Base Dexterity */
  baseDex: number;
  /** +0x0041 i16: Base Vitality */
  baseVit: number;
  /** +0x0043 i16: Character Level (1..150, Classic 1..50) */
  level: number;
  /** +0x0045 i16: Unspent Attribute Points */
  statPts: number;
  /** +0x0047 u64: 64-bit Experience */
  experience: bigint;
  /** +0x004F u32: Gold (overwritten on load by `CalculateGold` summing gold piles!) */
  gold: number;
  /** +0x0053 i32: Fixed-point `HP << 6` */
  hpBase: number;
  /** +0x0057 i32: Fixed-point `MaxHP << 6` */
  maxHpBase: number;
  /** +0x005B i32: Fixed-point `Mana << 6` */
  manaBase: number;
  /** +0x005F i32: Fixed-point `MaxMana << 6` */
  maxManaBase: number;
  /** +0x0063 u8[128]: Spell levels */
  spellLevels: number[];
  /** +0x00E3 u64: Memorized spell bitmask */
  memSpells: bigint;
  /** +0x00F3 PkItem[17]: Equipped body slots (0..16) */
  invBody: PkItem[];
  /** +0x0533 PkItem[70]: Main backpack item list */
  invList: PkItem[];
  /** +0x16B3 i8[70]: Main backpack `10x7` occupancy grid (`+id` bottom-left anchor, `-id` continuation, `0` empty) */
  invGrid: number[];
  /** +0x16F9 u8: Active item count in `invList` (0..70) */
  numInv: number;
  /** +0x16FA PkItem[8]: Belt quick-slots */
  spdList: PkItem[];
  /** +0x18FA PkItem[70]: Sigil inventory item list */
  sigilList: PkItem[];
  /** +0x2A7A i8[70]: Sigil `10x7` occupancy grid */
  sigilGrid: number[];
  /** +0x2AC0 u8: Active item count in `sigilList` (0..70) */
  numSigils: number;
  /** +0x2AC1 u8: Ironman/Nightmare/Speedrun run-state flag */
  runStateFlag: number;
  /** +0x2AC2 u8: `plr+0x6D` (clamped < 3 -> 0 on unpack) */
  field6d: number;
  /** +0x2AC3 u16: Combat counter (`plr+0x14E16`) */
  combatCounter: number;
  /** +0x2AC5 u8[4]: 4 Trait/Synergy slot IDs (`plr+0x14E0A`) */
  synergySlots: FixedTuple4;
  /** +0x2ACD i32: Highest difficulty completed (`_pHighestDiffCompleted`) */
  highestDiffCompleted: number;
  /** +0x2AD1 i32: Current difficulty (`_pCurrentDiff`, 0..8) */
  currentDiff: number;
  /** +0x2AD5 u8: Town vendor/gamble upgrade rank (0..25) */
  vendorUpgradeLvl: number;
  /** +0x2ADD i8[800]: Perks array (800 signed 1-byte ranks) */
  perks: number[];
  /** +0x2DFD u64: GC (Game-Changer) Traits 64-bit bitmask */
  gcTraitsMask: bigint;
  /** +0x2E0D u32: World init seed */
  worldSeed: number;
  /** +0x2E15 u8: Game Mode (`0..15`) */
  gameMode: number;
  /** +0x2E16 u8[15]: 15 Permanent Mastery ranks */
  masteries: number[];
  /** +0x2E25 u32: Total monsters killed (`version >= 0x1C`) */
  monstersKilled: number;
  /** Full cloned source buffer (`0x2E29` = 11,817B) preserving padding/untouched bytes bit-exact */
  rawBuffer: Uint8Array;
}

/**
 * Personal Stash (`trans` stream):
 * BE32 magic `'HEL4'` + BE32 version (`31`) + BE32 count + LE `int16[50]` (`10 cols x 5 rows`) + `count * 64B`.
 */
export interface PersonalStashData {
  magic: string;
  version: number;
  /** `int16[50]` (`10 cols x 5 rows`, `cell = row * 10 + col`) */
  grid: number[];
  /** Active packed items (`0..50`) */
  items: PkItem[];
}

/**
 * One page of the 100-page Shared Stash (`spstash` / `mpstash` / etc.):
 * BE32 count + LE `int16[130]` (`10 cols x 13 rows`) + `count * 64B`.
 */
export interface SharedStashPage {
  /** `int16[130]` (`10 cols x 13 rows`, `cell = row * 10 + col`) */
  grid: number[];
  /** Active packed items (`0..130`) */
  items: PkItem[];
}

/**
 * Shared Stash (`spstash` / `mpstash` / `clstash` / `cpstash` / `obstash` / `drkstash` / `ddstash`):
 * BE32 magic `'HEL4'` + BE32 version (`31`) + 100 `SharedStashPage`s.
 */
export interface SharedStashData {
  magic: string;
  version: number;
  /** Always 100 pages (`0..99`) */
  pages: SharedStashPage[];
}

/**
 * `additionalherodata` stream (`512` bytes = `0x200`).
 */
export interface AdditionalHeroData {
  /** +0x00 char[10]: e.g. `"v0.861"` / `"v0.869"` */
  createdVersion: string;
  /** +0x0A char[10]: e.g. `"v0.869"` */
  lastSavedVersion: string;
  /** +0x14 LE i32: Unlocked shared stash tab count (`1..100`) */
  unlockedStashTabs: number;
  /** +0x18 LE i32: Active shared stash tab index (`0..99`) */
  currentStashTab: number;
  /** Cloned 512-byte buffer preserving trailing padding bit-exact */
  rawBuffer: Uint8Array;
}

/**
 * `wpnswp` stream (`256` bytes = `4 * 64B` `PkItemStruct`).
 * `[0]` = Set 1 L-Hand, `[1]` = Set 1 R-Hand, `[2]` = Set 2 L-Hand, `[3]` = Set 2 R-Hand.
 */
export interface WeaponSwapData {
  items: [PkItem, PkItem, PkItem, PkItem];
}

/**
 * `spellhotkeys` stream (`192` bytes = `0xC0`: LE `u16[64]` + `u8[64]`).
 */
export interface SpellHotkeysData {
  /** +0x00 LE u16[64] */
  spellIds: number[];
  /** +0x80 u8[64] */
  spellTypes: number[];
}

/**
 * Unified container for a loaded TH4 save archive (`.ssv`/`.msv`/`.csv`/`.ksv`/etc.).
 * Holds parsed models, raw decoded streams, and opaque streams to preserve verbatim on export.
 */
export interface LoadedSave {
  fileName: string;
  heroStreamName: string;
  stashStreamName: string | null;
  hero: HeroData;
  personalStash: PersonalStashData | null;
  sharedStash: SharedStashData | null;
  additionalHeroData: AdditionalHeroData | null;
  weaponSwap: WeaponSwapData | null;
  spellHotkeys: SpellHotkeysData | null;
  /** All decoded MPQ streams keyed by stream name */
  rawStreams: Record<string, Uint8Array>;
  /** Unrecognized or auxiliary streams preserved verbatim on export */
  preserveRawStreams: Record<string, Uint8Array>;
  /** Unrecognized opaque MPQ hash/block entries preserved verbatim across MPQ rebuilds */
  unknownMpqEntries?: readonly MpqUnknownEntry[];
  /** True when active SP dungeon snapshot streams (`game`, `perml*`, `templ*`) exist in the archive */
  hasSpSessionStreams: boolean;
}
