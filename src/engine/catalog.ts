/**
 * Async browser JSON catalog loader & O(1) lookup index for Diablo: The Hell 4 (v0.872).
 *
 * Fetches `items.json`, `uniques.json`, `gems.json`, and `classes.json` from `baseUrl`
 * (default `'/data'`) and builds fast O(1) lookup maps:
 *   - `itemById` (`ItemDataEntry.id`)
 *   - `uniqueById` (`UniqueEntry.uIdx`)
 *   - `gemByItemId` (`GemEntry.itemId`, `1238..1357`)
 *   - `setById` (`SetEntry.setId`, `0..25`)
 *   - `subclassByKey` (`"${classId}:${sub1}:${sub2}"`)
 *   - `subclassById` (composite subclass ID `0..30`)
 */

import type {
  BuildCatalogData,
  ClassData,
  ClassEntry,
  GameCatalogs,
  GameModeEntry,
  GcTraitEntry,
  GemEntry,
  ItemDataEntry,
  PerkEntry,
  SetEntry,
  SpellEntry,
  StatTuple,
  SubclassEntry,
  SynergyEntry,
  UniqueEntry,
} from '../types/catalog';
import type { HeroData, PkItem } from '../types/save';
import { getSubclassTriple } from './hero';
import { CREATE_INFO_FLAGS } from './pkitem';

export interface RawCatalogPayloads {
  readonly items: ItemDataEntry[] | { items: ItemDataEntry[] };
  readonly uniques: UniqueEntry[] | { uniques: UniqueEntry[]; sets?: SetEntry[] };
  readonly gems: GemEntry[] | { gems: GemEntry[] };
  readonly classes: ClassData | Record<string, unknown>;
  readonly builds?: BuildCatalogData | Record<string, unknown> | null;
}

/** Build the composite subclass lookup key `${classId}:${sub1}:${sub2}`. */
export function makeSubclassKey(classId: number, sub1: number, sub2: number): string {
  return `${classId}:${sub1}:${sub2}`;
}

function asStatTuple(raw: unknown, fallback: StatTuple = [0, 0, 0, 0]): StatTuple {
  if (Array.isArray(raw) && raw.length >= 4) {
    return [
      Number(raw[0]) || 0,
      Number(raw[1]) || 0,
      Number(raw[2]) || 0,
      Number(raw[3]) || 0,
    ];
  }
  return fallback;
}

function normalizeClassData(raw: ClassData | Record<string, unknown>): ClassData {
  const obj = raw as Record<string, unknown>;

  const rawClasses = Array.isArray(obj.classes) ? obj.classes : [];
  const classes: ClassEntry[] = rawClasses.map((entry, idx) => {
    const c = entry as Record<string, unknown>;
    return {
      id: typeof c.id === 'number' ? c.id : idx,
      name: String(c.name ?? `Class ${idx}`),
      baseStats: asStatTuple(
        c.baseStats ?? [c.baseStr, c.baseMag, c.baseDex, c.baseVit],
      ),
    };
  });

  const rawSubclasses = Array.isArray(obj.subclasses) ? obj.subclasses : [];
  const subclasses: SubclassEntry[] = rawSubclasses.map((entry, idx) => {
    const s = entry as Record<string, unknown>;
    const id = typeof s.id === 'number' ? s.id : idx;
    const triple = getSubclassTriple(id);
    const classId = typeof s.classId === 'number' ? s.classId : triple.pClass;
    const sub1 = typeof s.sub1 === 'number' ? s.sub1 : triple.pSubClass1;
    const sub2 = typeof s.sub2 === 'number' ? s.sub2 : triple.pSubClass2;
    return {
      id,
      name: String(s.name ?? triple.name),
      classId,
      sub1,
      sub2,
      baseStats: asStatTuple(
        s.baseStats ?? [s.baseStr, s.baseMag, s.baseDex, s.baseVit],
      ),
      maxStats: asStatTuple(
        s.maxStats ?? [s.maxStr, s.maxMag, s.maxDex, s.maxVit],
      ),
      startItems: Array.isArray(s.startItems)
        ? s.startItems.map((x) => Number(x))
        : undefined,
    };
  });

  const expNormal = Array.isArray(obj.expNormal)
    ? obj.expNormal.map((x) => Number(x))
    : [];
  const expClassic = Array.isArray(obj.expClassic)
    ? obj.expClassic.map((x) => Number(x))
    : [];

  const rawModes = Array.isArray(obj.gameModes) ? obj.gameModes : [];
  const gameModes: GameModeEntry[] = rawModes.map((entry, idx) => {
    if (typeof entry === 'string') {
      return { id: idx, name: entry };
    }
    const m = entry as Record<string, unknown>;
    return {
      id: typeof m.id === 'number' ? m.id : idx,
      name: String(m.name ?? `Mode ${idx}`),
      description: typeof m.description === 'string' ? m.description : undefined,
      folder: typeof m.folder === 'string' ? m.folder : undefined,
      extension: typeof m.extension === 'string' ? m.extension : undefined,
      heroStream: typeof m.heroStream === 'string' ? m.heroStream : undefined,
      stashStream: typeof m.stashStream === 'string' ? m.stashStream : undefined,
    };
  });

  const spells: SpellEntry[] | undefined = Array.isArray(obj.spells)
    ? obj.spells.map((entry) => {
        const sp = entry as Record<string, unknown>;
        return {
          id: Number(sp.id) || 0,
          name: String(sp.name ?? ''),
          bookId: typeof sp.bookId === 'number' ? sp.bookId : -1,
          subclassMask: Number(sp.subclassMask) >>> 0,
          icon: typeof sp.icon === 'number' ? sp.icon : undefined,
          element: typeof sp.element === 'number' ? sp.element : undefined,
        };
      })
    : undefined;

  const masteryNames: string[] | undefined = Array.isArray(obj.masteryNames)
    ? obj.masteryNames.map((m) => String(m))
    : undefined;

  return {
    classes,
    subclasses,
    expNormal,
    expClassic,
    gameModes,
    spells,
    masteryNames,
  };
}

function normalizeBuildCatalog(
  raw: BuildCatalogData | Record<string, unknown> | null | undefined,
): BuildCatalogData | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const obj = raw as Record<string, unknown>;

  const rawSynergies = Array.isArray(obj.synergies) ? obj.synergies : [];
  const synergies: SynergyEntry[] = rawSynergies.map((entry) => {
    const s = entry as Record<string, unknown>;
    return {
      id: Number(s.id) || 0,
      name: String(s.name ?? ''),
      description: String(s.description ?? ''),
      classId: typeof s.classId === 'number' ? s.classId : undefined,
      subclassIds: Array.isArray(s.subclassIds)
        ? s.subclassIds.map((x) => Number(x))
        : undefined,
      statNote: typeof s.statNote === 'string' ? s.statNote : undefined,
    };
  });

  const rawTraits = Array.isArray(obj.gcTraits) ? obj.gcTraits : [];
  const gcTraits: GcTraitEntry[] = rawTraits.map((entry) => {
    const t = entry as Record<string, unknown>;
    const bit = Number(t.bit) || 0;
    const maskHex =
      typeof t.maskHex === 'string'
        ? t.maskHex
        : `0x${(1n << BigInt(Math.max(0, Math.min(63, bit)))).toString(16)}`;
    return {
      bit,
      maskHex,
      name: String(t.name ?? ''),
      description: String(t.description ?? ''),
      statNote: typeof t.statNote === 'string' ? t.statNote : undefined,
    };
  });

  const rawPerks = Array.isArray(obj.perks) ? obj.perks : [];
  const perks: PerkEntry[] = rawPerks.map((entry) => {
    const p = entry as Record<string, unknown>;
    return {
      id: Number(p.id) || 0,
      name: String(p.name ?? ''),
      description: String(p.description ?? ''),
      maxRank: typeof p.maxRank === 'number' ? p.maxRank : 1,
      category: typeof p.category === 'string' ? p.category : undefined,
      subclassMask: typeof p.subclassMask === 'number' ? p.subclassMask >>> 0 : undefined,
    };
  });

  return {
    version: typeof obj.version === 'string' ? obj.version : undefined,
    memSpellBitOffset: typeof obj.memSpellBitOffset === 'number' ? obj.memSpellBitOffset : -1,
    synergies,
    gcTraits,
    perks,
  };
}

/**
 * Pure synchronous indexer turning raw JSON payloads into a `GameCatalogs` bundle
 * with O(1) Maps. Usable in both browser (`loadCatalogs`) and offline tests.
 */
export function buildCatalogIndex(raw: RawCatalogPayloads): GameCatalogs {
  const items: ItemDataEntry[] = Array.isArray(raw.items)
    ? raw.items
    : Array.isArray(raw.items?.items)
      ? raw.items.items
      : [];

  const uniques: UniqueEntry[] = Array.isArray(raw.uniques)
    ? raw.uniques
    : Array.isArray(raw.uniques?.uniques)
      ? raw.uniques.uniques
      : [];

  let sets: SetEntry[] =
    !Array.isArray(raw.uniques) && Array.isArray(raw.uniques?.sets)
      ? raw.uniques.sets
      : [];

  const gems: GemEntry[] = Array.isArray(raw.gems)
    ? raw.gems
    : Array.isArray(raw.gems?.gems)
      ? raw.gems.gems
      : [];

  const classData = normalizeClassData(raw.classes);

  const itemById = new Map<number, ItemDataEntry>();
  for (const item of items) {
    itemById.set(item.id, item);
  }

  const uniqueById = new Map<number, UniqueEntry>();
  for (const u of uniques) {
    uniqueById.set(u.uIdx, u);
  }

  // If sets array wasn't provided alongside uniques, derive piece lists from unique.setId >= 0
  if (sets.length === 0 && uniques.length > 0) {
    const derived = new Map<number, number[]>();
    for (const u of uniques) {
      if (u.setId >= 0) {
        let list = derived.get(u.setId);
        if (!list) {
          list = [];
          derived.set(u.setId, list);
        }
        list.push(u.uIdx);
      }
    }
    sets = [...derived.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([setId, pieceUIds]) => ({
        setId,
        name: `Set #${setId}`,
        pieceUIds,
      }));
  }

  const setById = new Map<number, SetEntry>();
  for (const s of sets) {
    setById.set(s.setId, s);
  }

  const gemByItemId = new Map<number, GemEntry>();
  for (const g of gems) {
    gemByItemId.set(g.itemId, g);
  }

  const subclassByKey = new Map<string, SubclassEntry>();
  const subclassById = new Map<number, SubclassEntry>();
  for (const sub of classData.subclasses) {
    subclassByKey.set(makeSubclassKey(sub.classId, sub.sub1, sub.sub2), sub);
    subclassById.set(sub.id, sub);
  }

  const builds = normalizeBuildCatalog(raw.builds);
  const synergyById = new Map<number, SynergyEntry>();
  const gcTraitByBit = new Map<number, GcTraitEntry>();
  const perkById = new Map<number, PerkEntry>();
  if (builds) {
    for (const syn of builds.synergies) {
      synergyById.set(syn.id, syn);
    }
    for (const trait of builds.gcTraits) {
      gcTraitByBit.set(trait.bit, trait);
    }
    for (const perk of builds.perks) {
      perkById.set(perk.id, perk);
    }
  }

  return {
    items,
    uniques,
    sets,
    gems,
    classData,
    builds,
    itemById,
    uniqueById,
    gemByItemId,
    setById,
    subclassByKey,
    subclassById,
    synergyById,
    gcTraitByBit,
    perkById,
  };
}

async function fetchJson<T>(url: string, fetchFn: typeof fetch): Promise<T> {
  const res = await fetchFn(url);
  if (!res.ok) {
    throw new Error(`Failed to load catalog "${url}": HTTP ${res.status} ${res.statusText}`);
  }
  return (await res.json()) as T;
}

/**
 * Async browser catalog loader fetching `items.json`, `uniques.json`, `gems.json`, `classes.json`,
 * and optional `builds.json` from `baseUrl` (default `'./data'`) in parallel and constructing O(1) lookup maps.
 */
export async function loadCatalogs(
  baseUrl = './data',
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<GameCatalogs> {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const [items, uniques, gems, classes, builds] = await Promise.all([
    fetchJson<RawCatalogPayloads['items']>(`${cleanBase}/items.json`, fetchFn),
    fetchJson<RawCatalogPayloads['uniques']>(`${cleanBase}/uniques.json`, fetchFn),
    fetchJson<RawCatalogPayloads['gems']>(`${cleanBase}/gems.json`, fetchFn),
    fetchJson<RawCatalogPayloads['classes']>(`${cleanBase}/classes.json`, fetchFn),
    fetchJson<RawCatalogPayloads['builds']>(`${cleanBase}/builds.json`, fetchFn).catch(() => null),
  ]);

  return buildCatalogIndex({ items, uniques, gems, classes, builds });
}

/**
 * Resolve an item's inventory grid dimensions (`w x h` cells) using `UniqueEntry` cursor override
 * when present, falling back to `ItemDataEntry` and finally `1x1`.
 */
export function getItemGridSize(
  item: PkItem,
  catalogs?: GameCatalogs | null,
): { w: number; h: number } {
  if (!catalogs) {
    return { w: 1, h: 1 };
  }
  if ((item.iCreateInfo & CREATE_INFO_FLAGS.UNIQUE_OR_SET) !== 0 && item.iUniqueId >= 0) {
    const uniq = catalogs.uniqueById.get(item.iUniqueId);
    if (uniq && uniq.w >= 1 && uniq.h >= 1) {
      return { w: uniq.w, h: uniq.h };
    }
  }
  const base = catalogs.itemById.get(item.wIndx);
  if (base && base.w >= 1 && base.h >= 1) {
    return { w: base.w, h: base.h };
  }
  return { w: 1, h: 1 };
}

/**
 * Return the active gem bonus text based on TH4's weapon vs armor check (`ItemData._iClass === 1`).
 */
export function getGemBonusText(gem: GemEntry, itemData?: ItemDataEntry | null): string {
  return itemData?.iClass === 1 ? gem.weaponText : gem.armorText;
}

/** Resolve a hero's `SubclassEntry` in O(1) from `(pClass, pSubClass1, pSubClass2)`. */
export function getSubclassForHero(
  hero: Pick<HeroData, 'pClass' | 'pSubClass1' | 'pSubClass2'>,
  catalogs?: GameCatalogs | null,
): SubclassEntry | undefined {
  if (!catalogs) {
    return undefined;
  }
  return catalogs.subclassByKey.get(
    makeSubclassKey(hero.pClass, hero.pSubClass1, hero.pSubClass2),
  );
}
