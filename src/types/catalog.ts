/**
 * Static & RAM-dumped game catalog TypeScript interfaces for Diablo: The Hell 4 (v0.869).
 *
 * Matches the JSON catalogs served from `public/data/`:
 *   - `items.json`   -> `ItemDataEntry[]`
 *   - `uniques.json` -> `{ uniques: UniqueEntry[]; sets: SetEntry[] }` (or `UniqueEntry[]`)
 *   - `gems.json`    -> `GemEntry[]`
 *   - `classes.json` -> `ClassData`
 */

export interface ItemDataEntry {
  readonly id: number;
  readonly name: string;
  readonly shortName: string;
  /** 1 = Weapon, 2 = Armor/Shield/Jewelry, 4 = Gold/Misc */
  readonly iClass: number;
  /** Equip location: 1=1H, 2=2H, 3=Chest, 4=Head, 5=Ring, 6=Amulet, 7=Inv, 9=Belt, 10=Gloves, 11=Boots */
  readonly iLoc: number;
  readonly iCurs: number;
  /** Item type enum (0=Misc, 1=Sword..11=Gold, 12=Ring/Sigil, 13=Amulet, 14=Belt, 15=Gloves, 16=Boots, 18=Oil/Book) */
  readonly iType: number;
  readonly iUid: number;
  /** Misc/consumable/sigil ID (0x19 = Sigil, 0x18 = Scroll/Book) */
  readonly iMiscId: number;
  readonly iDropMode: number;
  readonly iRnd: number;
  readonly qlvl: number;
  readonly minDur: number;
  readonly maxDur: number;
  readonly minDmg: number;
  readonly maxDmg: number;
  readonly minAC: number;
  readonly maxAC: number;
  readonly reqStr: number;
  readonly reqMag: number;
  readonly reqDex: number;
  readonly reqVit: number;
  readonly reqLvl: number;
  /** Inventory grid width in cells (>= 1) */
  readonly w: number;
  /** Inventory grid height in cells (>= 1) */
  readonly h: number;
  readonly value: number;
  readonly iSpell?: number;
  readonly usable?: boolean;
}

export interface SetBonusTier {
  readonly pieces: number;
  readonly lines: readonly string[];
}

export interface UniqueEntry {
  /** Index in TH4 `UniqueList` (0..4925) written to `PkItem.iUniqueId` */
  readonly uIdx: number;
  readonly name: string;
  /** Index in TH4 `ItemData` (0..2894) written to `PkItem.wIndx` */
  readonly baseIdx: number;
  readonly uUid: number;
  /** -1 for true Unique; 0..25 indexing `SetEntry.setId` for Set items */
  readonly setId: number;
  readonly minLvl: number;
  readonly numAffixes: number;
  readonly value: number;
  /** >= 0 overrides base `ItemData.iCurs` for sprite & grid dimensions */
  readonly cursOverride: number;
  /** Inventory grid width in cells (>= 1) */
  readonly w: number;
  /** Inventory grid height in cells (>= 1) */
  readonly h: number;
  readonly uidMatched: boolean;
  /** Human-readable TH4 unique affix tooltip lines */
  readonly affixes?: readonly string[];
}

export interface SetEntry {
  readonly setId: number;
  readonly name: string;
  readonly pieceUIds: readonly number[];
  /** Set piece-count bonus tiers (e.g., 2 pieces, 3 pieces, Full Set) */
  readonly bonuses?: readonly SetBonusTier[];
}

export interface GemEntry {
  /** Index in TH4 `GemTable` (0..119) */
  readonly index: number;
  /** Exact `ItemData` base index (`0x04D6..0x054D` = 1238..1357) stored in `PkItem.iSockets[]` */
  readonly itemId: number;
  readonly name: string;
  readonly typeName: string;
  /** Grade 1..10 (I..X) */
  readonly grade: number;
  /** Gem bonus type 0..23 applied when socketed in Weapon (`iClass === 1`) */
  readonly weaponBonusType: number;
  readonly weaponVal?: number;
  readonly weaponMin: number;
  readonly weaponMax: number;
  /** Gem bonus type 0..23 applied when socketed in Armor/Shield/Jewelry (`iClass !== 1`) */
  readonly armorBonusType: number;
  readonly armorVal?: number;
  readonly armorMin: number;
  readonly armorMax: number;
  readonly weaponText: string;
  readonly armorText: string;
  readonly family?: number;
}

export type StatTuple = readonly [str: number, mag: number, dex: number, vit: number];

export interface ClassEntry {
  /** Parent class ID (0..5: Warrior, Archer, Mage, Monk, Rogue, Savage) */
  readonly id: number;
  readonly name: string;
  readonly baseStats: StatTuple;
}

export interface SubclassEntry {
  /** Composite subclass ID (0..30) from `GetSubclassId` (`0x01E3166F`) */
  readonly id: number;
  readonly name: string;
  /** `_pClass` (0..5) */
  readonly classId: number;
  /** `_pSubClass1` */
  readonly sub1: number;
  /** `_pSubClass2` */
  readonly sub2: number;
  readonly baseStats: StatTuple;
  readonly maxStats: StatTuple;
  readonly startItems?: readonly number[];
}

export interface GameModeEntry {
  readonly id: number;
  readonly name: string;
  readonly description?: string;
  readonly folder?: string;
  readonly extension?: string;
  readonly heroStream?: string;
  readonly stashStream?: string;
}

export interface SpellEntry {
  readonly id: number;
  readonly name: string;
  /** `-1` = unlearnable */
  readonly bookId: number;
  /** Bitmask over composite subclass IDs (0..30) */
  readonly subclassMask: number;
  /** 1-based `SpelIcon.CEL` frame index (`SpellData + 0x01`) */
  readonly icon?: number;
  /** Element / School (`SpellData + 0x03`: 0=Phys, 1=Fire, 2=Light, 3=Arcane, 4=Acid, 5=Holy, 6=Cold, -1=Neutral) */
  readonly element?: number;
}

export interface ClassData {
  readonly classes: readonly ClassEntry[];
  readonly subclasses: readonly SubclassEntry[];
  /** Experience thresholds for Normal TH4 modes (indices 0..151, Lv 1..150) */
  readonly expNormal: readonly number[];
  /** Experience thresholds for Classic mode (`gameMode === 9`, indices 0..51, Lv 1..50) */
  readonly expClassic: readonly number[];
  readonly gameModes: readonly GameModeEntry[];
  readonly spells?: readonly SpellEntry[];
  readonly masteryNames?: readonly string[];
}

export interface SynergyEntry {
  readonly id: number;
  readonly name: string;
  readonly description: string;
  readonly classId?: number;
  readonly subclassIds?: readonly number[];
  readonly statNote?: string;
}

export interface GcTraitEntry {
  readonly bit: number;
  readonly maskHex: string;
  readonly name: string;
  readonly description: string;
  readonly statNote?: string;
}

export interface PerkEntry {
  readonly id: number;
  readonly name: string;
  readonly description: string;
  readonly maxRank: number;
  readonly category?: string;
  readonly subclassMask?: number;
}

export interface BuildCatalogData {
  readonly version?: string;
  /** Bit offset mapping `SpellEntry.id` -> `HeroData.memSpells` bit (`-1` => `1n << BigInt(id - 1)`) */
  readonly memSpellBitOffset: number;
  readonly synergies: readonly SynergyEntry[];
  readonly gcTraits: readonly GcTraitEntry[];
  readonly perks: readonly PerkEntry[];
}

export interface GameCatalogs {
  readonly items: readonly ItemDataEntry[];
  readonly uniques: readonly UniqueEntry[];
  readonly sets: readonly SetEntry[];
  readonly gems: readonly GemEntry[];
  readonly classData: ClassData;
  readonly builds: BuildCatalogData | null;
  /** O(1) lookup by `ItemDataEntry.id` */
  readonly itemById: ReadonlyMap<number, ItemDataEntry>;
  /** O(1) lookup by `UniqueEntry.uIdx` */
  readonly uniqueById: ReadonlyMap<number, UniqueEntry>;
  /** O(1) lookup by `GemEntry.itemId` (`1238..1357`) */
  readonly gemByItemId: ReadonlyMap<number, GemEntry>;
  /** O(1) lookup by `SetEntry.setId` (`0..25`) */
  readonly setById: ReadonlyMap<number, SetEntry>;
  /** O(1) lookup by composite key `${classId}:${sub1}:${sub2}` */
  readonly subclassByKey: ReadonlyMap<string, SubclassEntry>;
  /** O(1) lookup by composite subclass ID `0..30` */
  readonly subclassById: ReadonlyMap<number, SubclassEntry>;
  /** O(1) lookup by `SynergyEntry.id` */
  readonly synergyById: ReadonlyMap<number, SynergyEntry>;
  /** O(1) lookup by `GcTraitEntry.bit` (`0..63`) */
  readonly gcTraitByBit: ReadonlyMap<number, GcTraitEntry>;
  /** O(1) lookup by `PerkEntry.id` (`0..799`) */
  readonly perkById: ReadonlyMap<number, PerkEntry>;
}
