/**
 * Browser-native Sprite Atlas Engine for Diablo: The Hell 4 (v0.872).
 *
 * Loads `public/sprites/manifest.json` (exported by `scripts/export_sprites.py`)
 * and resolves TH4 `iCurs` / `cursOverride` indices into exact lossless WebP
 * atlas slices with zero Node dependencies.
 */

import type { GameCatalogs, GemEntry, UniqueEntry } from '../types/catalog';
import type { PkItem } from '../types/save';
import { CREATE_INFO_FLAGS, GOLD_ITEM_INDEX, isEmptyPkItem } from './pkitem';

export interface SpriteAtlasInfo {
  readonly file: string;
  readonly w: number;
  readonly h: number;
}

export type SpriteFrameRect = readonly [
  atlasIdx: number,
  x: number,
  y: number,
  w: number,
  h: number,
];

export interface SpriteManifest {
  readonly version: string;
  readonly atlases: readonly SpriteAtlasInfo[];
  /** Keyed directly by TH4 `iCurs` / `cursOverride` (stringified integer): `[atlasIdx, x, y, w, h]` */
  readonly frames: Readonly<Record<string, SpriteFrameRect>>;
}

export interface ResolvedSprite {
  readonly url: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly atlasW: number;
  readonly atlasH: number;
}

export const GOLD_CURS_SMALL = 4;
export const GOLD_CURS_MEDIUM = 5;
export const GOLD_CURS_LARGE = 6;

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}

function isValidSpriteManifest(raw: unknown): raw is SpriteManifest {
  if (typeof raw !== 'object' || raw === null) return false;
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj.version === 'string' &&
    Array.isArray(obj.atlases) &&
    typeof obj.frames === 'object' &&
    obj.frames !== null
  );
}

/**
 * Fetch and validate `${baseUrl}/manifest.json`.
 * Returns `null` gracefully on network/HTTP/parse errors (never throws).
 */
export async function loadSpriteManifest(
  baseUrl = './sprites',
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<SpriteManifest | null> {
  if (typeof fetchFn !== 'function') {
    return null;
  }

  try {
    const cleanBase = normalizeBaseUrl(baseUrl);
    const res = await fetchFn(`${cleanBase}/manifest.json`);
    if (!res.ok) {
      return null;
    }
    const json: unknown = await res.json();
    return isValidSpriteManifest(json) ? json : null;
  } catch {
    return null;
  }
}

/**
 * Resolve the TH4 sprite cursor index (`iCurs` / `cursOverride`) for a packed `PkItem`.
 *
 * - Empty item (`wIndx === 0xFFFF`): returns `null`.
 * - Gold pile (`wIndx === 0`): authentic TH4 `SetGoldCurs` (`0x01E3E8BA`) pile cursor (`>= 2500 -> 6`, `> 1000 -> 5`, else `4` / `base.iCurs`).
 * - Unique / Set (`(iCreateInfo & 0x20) !== 0 && iUniqueId >= 0`): prefers `unique.cursOverride >= 0`, else base `iCurs`.
 * - All other items: base `ItemDataEntry.iCurs`.
 */
export function getItemSpriteCurs(
  item: PkItem,
  catalogs: GameCatalogs | null,
): number | null {
  if (isEmptyPkItem(item)) {
    return null;
  }

  const base = catalogs?.itemById.get(item.wIndx);

  if (item.wIndx === GOLD_ITEM_INDEX) {
    if (item.ivalue >= 2500) return GOLD_CURS_LARGE;
    if (item.ivalue > 1000) return GOLD_CURS_MEDIUM;
    return base?.iCurs ?? GOLD_CURS_SMALL;
  }

  if (
    (item.iCreateInfo & CREATE_INFO_FLAGS.UNIQUE_OR_SET) !== 0 &&
    item.iUniqueId >= 0 &&
    catalogs
  ) {
    const unique = catalogs.uniqueById.get(item.iUniqueId);
    if (unique) {
      if (unique.cursOverride >= 0) {
        return unique.cursOverride;
      }
      const uniqueBase = base ?? catalogs.itemById.get(unique.baseIdx);
      return uniqueBase ? uniqueBase.iCurs : null;
    }
  }

  return base ? base.iCurs : null;
}

/**
 * Resolve the TH4 sprite cursor index (`cursOverride` or base `iCurs`) for a `UniqueEntry` (Unique or Set piece).
 */
export function getUniqueSpriteCurs(
  unique: UniqueEntry,
  catalogs: GameCatalogs | null,
): number | null {
  if (unique.cursOverride >= 0) {
    return unique.cursOverride;
  }
  const base = catalogs?.itemById.get(unique.baseIdx);
  return base ? base.iCurs : null;
}

/**
 * Resolve the TH4 sprite cursor index (`iCurs`) for a `GemEntry`.
 */
export function getGemSpriteCurs(
  gem: GemEntry,
  catalogs: GameCatalogs | null,
): number | null {
  const base = catalogs?.itemById.get(gem.itemId);
  return base ? base.iCurs : null;
}

/**
 * Resolve a TH4 cursor index (`iCurs`) against a loaded `SpriteManifest`.
 * Falls back from Gold pile variants (`5` / `6`) to `4` if only the base gold frame exists.
 */
export function resolveSprite(
  manifest: SpriteManifest | null,
  curs: number | null,
  baseUrl = './sprites',
): ResolvedSprite | null {
  if (!manifest || curs === null || !Number.isFinite(curs)) {
    return null;
  }

  let frame = manifest.frames[String(curs)];
  if (!frame && (curs === GOLD_CURS_MEDIUM || curs === GOLD_CURS_LARGE)) {
    frame = manifest.frames[String(GOLD_CURS_SMALL)];
  }
  if (!frame) {
    return null;
  }

  const [atlasIdx, x, y, w, h] = frame;
  const atlas = manifest.atlases[atlasIdx];
  if (!atlas || w <= 0 || h <= 0 || atlas.w <= 0 || atlas.h <= 0) {
    return null;
  }

  const cleanBase = normalizeBaseUrl(baseUrl);
  return {
    url: `${cleanBase}/${atlas.file}`,
    x,
    y,
    w,
    h,
    atlasW: atlas.w,
    atlasH: atlas.h,
  };
}

// ============================================================================
// Spell Icon Sprite Atlas (`Data\SpelIcon.CEL` + `ActBlue.trn` / `Orange.trn`)
// ============================================================================

export type SpellIconVariant = 'blue' | 'orange';

const SUMMON_ICON_OVERRIDES: Readonly<Record<number, Readonly<Record<number, number>>>> = {
  // Subclass 10 (Demonologist): Lesser / Common / Greater summon
  10: { 52: 177, 53: 79, 54: 164 },
  // Subclass 11 (Necromancer): Lesser / Common / Greater summon
  11: { 52: 65, 53: 31, 54: 67 },
  // Subclass 12 (Beastmaster): Lesser / Common / Greater summon
  12: { 52: 174, 53: 133, 54: 158 },
};

function normalizeSpriteManifest(raw: unknown): SpriteManifest | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.version !== 'string' ||
    !Array.isArray(obj.atlases) ||
    typeof obj.frames !== 'object' ||
    obj.frames === null
  ) {
    return null;
  }

  // Canonical `SpriteManifest` shape: atlases = [{ file, w, h }]
  if (
    obj.atlases.length === 0 ||
    (typeof obj.atlases[0] === 'object' && obj.atlases[0] !== null)
  ) {
    return obj as unknown as SpriteManifest;
  }

  // Fallback compatibility for `{ atlases: string[], atlasSizes: [w, h][] }`
  if (Array.isArray(obj.atlasSizes) && obj.atlasSizes.length === obj.atlases.length) {
    const atlases: SpriteAtlasInfo[] = obj.atlases.map((file, idx) => {
      const sz = (obj.atlasSizes as unknown[])[idx];
      const w = Array.isArray(sz) ? Number(sz[0]) || 0 : 0;
      const h = Array.isArray(sz) ? Number(sz[1]) || 0 : 0;
      return { file: String(file), w, h };
    });
    return {
      version: obj.version,
      atlases,
      frames: obj.frames as Readonly<Record<string, SpriteFrameRect>>,
    };
  }

  return null;
}

/**
 * Fetch and validate `${baseUrl}/spells_manifest.json`.
 * Returns `null` gracefully on network/HTTP/parse errors (never throws).
 */
export async function loadSpellSpriteManifest(
  baseUrl = './sprites',
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<SpriteManifest | null> {
  if (typeof fetchFn !== 'function') {
    return null;
  }

  try {
    const cleanBase = normalizeBaseUrl(baseUrl);
    const res = await fetchFn(`${cleanBase}/spells_manifest.json`);
    if (!res.ok) {
      return null;
    }
    const json: unknown = await res.json();
    return normalizeSpriteManifest(json);
  } catch {
    return null;
  }
}

/**
 * Resolve the 1-based `SpelIcon.CEL` icon ID for a spell, applying TH4's dynamic
 * `GetSpellIcon` (`0x020088C9`) subclass overrides for Summons (`#52..#54`) and Fury (`#22`).
 */
export function getSpellIconId(
  spellId: number,
  catalogs: GameCatalogs | null,
  compositeSubclassId?: number,
): number | null {
  if (compositeSubclassId !== undefined) {
    const summonMap = SUMMON_ICON_OVERRIDES[compositeSubclassId];
    if (summonMap && summonMap[spellId] !== undefined) {
      return summonMap[spellId]!;
    }
    if (spellId === 22) {
      if (compositeSubclassId >= 8 && compositeSubclassId <= 13) {
        return 100; // Concentration (caster subclasses 8..13)
      }
      if (compositeSubclassId === 15) {
        return 211; // Battle Trance (Kensei)
      }
    }
  }

  const spell = catalogs?.classData.spells?.find((s) => s.id === spellId);
  return typeof spell?.icon === 'number' && spell.icon > 0 ? spell.icon : null;
}

/**
 * Resolve a 1-based TH4 spell icon ID against a loaded spell `SpriteManifest`.
 * - `variant = 'blue'` (default): `ActBlue.trn` memorized spellbook icon (`"<icon>"`)
 * - `variant = 'orange'`: `Orange.trn` staff/charge icon (`"o:<icon>"`, falling back to `"<icon>"`)
 */
export function resolveSpellSprite(
  manifest: SpriteManifest | null,
  iconId: number | null,
  baseUrl = './sprites',
  variant: SpellIconVariant = 'blue',
): ResolvedSprite | null {
  if (!manifest || iconId === null || !Number.isFinite(iconId)) {
    return null;
  }

  const key = variant === 'orange' ? `o:${iconId}` : String(iconId);
  let frame = manifest.frames[key];
  if (!frame && variant === 'orange') {
    frame = manifest.frames[String(iconId)];
  }
  if (!frame) {
    return null;
  }

  const [atlasIdx, x, y, w, h] = frame;
  const atlas = manifest.atlases[atlasIdx];
  if (!atlas || w <= 0 || h <= 0 || atlas.w <= 0 || atlas.h <= 0) {
    return null;
  }

  const cleanBase = normalizeBaseUrl(baseUrl);
  return {
    url: `${cleanBase}/${atlas.file}`,
    x,
    y,
    w,
    h,
    atlasW: atlas.w,
    atlasH: atlas.h,
  };
}
