/**
 * High-level browser-native TH4 Save Archive facade (`loadSaveArchive`, `exportSaveArchive`,
 * `triggerSaveDownload`) and pure React-friendly immutable container mutation helpers.
 *
 * Bridges MPQ v1 (`mpq.ts`), D1 SHA-0 codec (`codec.ts`), Hero/Stash binary codecs,
 * bottom-left Grid engine (`grid.ts`), and Item/Gold invariants cleanly.
 */

import type { GameCatalogs } from '../types/catalog';
import type {
  HeroData,
  LoadedSave,
  PersonalStashData,
  PkItem,
  SharedStashData,
  SharedStashPage,
  WeaponSwapData,
} from '../types/save';
import type { EditorTabId, ItemDisplayInfo, SelectedItemRef, SpawnTargetContainer } from '../types/ui';
import { getItemGridSize } from './catalog';
import { codecDecode, codecEncode } from './codec';
import {
  addItemToListAndGrid,
  autoSortGrid,
  canPlaceInGrid,
  getItemFootprintInGrid,
  GRID_SPECS,
  MAX_SAFE_HERO_GOLD,
  placeItemInGrid,
  rebuildGridValidation,
  removeItemFromGrid,
  removeItemFromListAndGrid,
  type GridSortKey,
} from './grid';
import { describeItem } from './itemDisplay';
import {
  cloneHero,
  HERO_MAGIC_U32_LE,
  HERO_SIZE_V26_MIN,
  INVBODY_COUNT,
  INVBODY_SLOTS,
  parseHero,
  serializeHero,
} from './hero';
import { buildMpq, getSpSessionFileNames, isSpSessionFile, parseMpq } from './mpq';
import {
  clonePkItem,
  createEmptyPkItem,
  encodeBId,
  generateItemSeed,
  getItemIdentified,
  getItemMagical,
  isEmptyPkItem,
  isGemItemId,
  isGoldPkItem,
} from './pkitem';
import {
  createEmptyPersonalStash,
  createEmptySharedStash,
  parseAdditionalHeroData,
  parsePersonalStash,
  parseSharedStash,
  parseSpellHotkeys,
  parseWeaponSwap,
  serializeAdditionalHeroData,
  serializePersonalStash,
  serializeSharedStash,
  serializeSpellHotkeys,
  serializeWeaponSwap,
  SHARED_STASH_PAGE_COUNT,
} from './stash';

const HERO_STREAM_CANDIDATES: readonly string[] = [
  'sphero',
  'mphero',
  'clhero',
  'cphero',
  'obhero',
  'drkhero',
  'ddhero',
  'mchero',
  'fpshero',
  'hero',
];

const STASH_STREAM_CANDIDATES: readonly string[] = [
  'spstash',
  'mpstash',
  'clstash',
  'cpstash',
  'obstash',
  'drkstash',
  'ddstash',
  'stash',
];

const HERO_TO_STASH_STREAM: Readonly<Record<string, string>> = {
  sphero: 'spstash',
  mphero: 'mpstash',
  clhero: 'clstash',
  cphero: 'cpstash',
  obhero: 'obstash',
  drkhero: 'drkstash',
  ddhero: 'ddstash',
};

export interface ExportSaveOptions {
  /**
   * Strip SP active dungeon snapshot streams (`game`, `perml*`, `templ*`) so TH4 loads
   * the edited `sphero` cleanly in Town on next load. Defaults to `save.hasSpSessionStreams`.
   */
  readonly stripSpSession?: boolean;
  /** Run `rebuildGridValidation` on all grid containers before serialization. Default: `true`. */
  readonly validateGrids?: boolean;
  /** Optional loaded game catalogs for exact item `w x h` grid validation. */
  readonly catalogs?: GameCatalogs | null;
}

export interface ExportSaveResult {
  readonly bytes: Uint8Array;
  readonly fileName: string;
  readonly strippedStreams: string[];
  readonly includedStreams: string[];
}

export type GridContainerKind = 'invList' | 'sigilList' | 'personalStash' | 'sharedStash';

export interface SpawnItemResult {
  readonly save: LoadedSave;
  readonly placed: boolean;
  readonly ref: SelectedItemRef | null;
  readonly error?: string;
}

export interface MoveItemResult {
  readonly save: LoadedSave;
  readonly moved: boolean;
}

export interface TransferItemResult {
  readonly save: LoadedSave;
  readonly transferred: boolean;
  readonly ref: SelectedItemRef | null;
  readonly error?: string;
}

export interface DragPlaceResult {
  readonly save: LoadedSave;
  readonly moved: boolean;
  readonly ref: SelectedItemRef | null;
  readonly error?: string;
}

export interface AutoSortSaveResult {
  readonly save: LoadedSave;
  readonly sorted: boolean;
  readonly error?: string;
}

function inferStashStreamName(heroStreamName: string): string {
  return HERO_TO_STASH_STREAM[heroStreamName.toLowerCase()] ?? 'spstash';
}

function startsWithHeroMagic(bytes: Uint8Array): boolean {
  if (bytes.byteLength < HERO_SIZE_V26_MIN) {
    return false;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(0, true) === HERO_MAGIC_U32_LE;
}

function clonePersonalStash(stash: PersonalStashData): PersonalStashData {
  return {
    magic: stash.magic,
    version: stash.version,
    grid: [...stash.grid],
    items: stash.items.map(clonePkItem),
  };
}

function cloneSharedStashPage(page: SharedStashPage): SharedStashPage {
  return {
    grid: [...page.grid],
    items: page.items.map(clonePkItem),
  };
}

function cloneSharedStash(stash: SharedStashData): SharedStashData {
  return {
    magic: stash.magic,
    version: stash.version,
    pages: stash.pages.map(cloneSharedStashPage),
  };
}

function cloneWeaponSwap(swap: WeaponSwapData): WeaponSwapData {
  return {
    items: [
      clonePkItem(swap.items[0]),
      clonePkItem(swap.items[1]),
      clonePkItem(swap.items[2]),
      clonePkItem(swap.items[3]),
    ],
  };
}

/** Recalculate `hero.gold` from all gold piles in `spdList` + `invList[0..numInv-1]`. */
function recalculateHeroGoldFromPiles(hero: HeroData): void {
  let sum = 0;
  for (let i = 0; i < hero.spdList.length; i++) {
    const slot = hero.spdList[i];
    if (slot && isGoldPkItem(slot)) {
      sum += Math.max(0, slot.ivalue);
    }
  }
  const activeInv = Math.min(Math.max(0, hero.numInv), hero.invList.length);
  for (let i = 0; i < activeInv; i++) {
    const slot = hero.invList[i];
    if (slot && isGoldPkItem(slot)) {
      sum += Math.max(0, slot.ivalue);
    }
  }
  hero.gold = Math.min(sum, MAX_SAFE_HERO_GOLD);
}

/**
 * Parse and decode a TH4 MPQ v1 save file (`.ssv`, `.msv`, `.csv`, `.ksv`, `.osv`, `.dsv`, etc.)
 * into a unified `LoadedSave` model with lossless stream preservation.
 */
export function loadSaveArchive(input: ArrayBuffer | Uint8Array, fileName: string): LoadedSave {
  const archive = parseMpq(input);
  const rawStreams: Record<string, Uint8Array> = {};

  for (const [name, encodedBytes] of archive.files.entries()) {
    const decoded = codecDecode(encodedBytes);
    if (!decoded.valid) {
      throw new Error(
        `Stream "${name}" in "${fileName}" failed TH4 codec SHA-0 checksum verification ` +
          `(got 0x${decoded.checksum.toString(16)}, expected 0x${decoded.expectedChecksum.toString(16)}).`,
      );
    }
    rawStreams[name] = decoded.data;
  }

  // Auto-detect hero stream
  let heroStreamName: string | null = null;
  for (const candidate of HERO_STREAM_CANDIDATES) {
    if (rawStreams[candidate]) {
      heroStreamName = candidate;
      break;
    }
  }
  if (!heroStreamName) {
    for (const [name, data] of Object.entries(rawStreams)) {
      if (startsWithHeroMagic(data)) {
        heroStreamName = name;
        break;
      }
    }
  }
  if (!heroStreamName || !rawStreams[heroStreamName]) {
    throw new Error(
      `No TH4 hero stream (sphero/mphero/clhero/cphero/etc.) found in "${fileName}".`,
    );
  }

  // Auto-detect shared stash stream
  let stashStreamName: string | null = null;
  for (const candidate of STASH_STREAM_CANDIDATES) {
    if (rawStreams[candidate]) {
      stashStreamName = candidate;
      break;
    }
  }

  const hero = parseHero(rawStreams[heroStreamName]!);
  const personalStash = rawStreams['trans'] ? parsePersonalStash(rawStreams['trans']!) : null;
  const sharedStash =
    stashStreamName && rawStreams[stashStreamName]
      ? parseSharedStash(rawStreams[stashStreamName]!)
      : null;
  const additionalHeroData = rawStreams['additionalherodata']
    ? parseAdditionalHeroData(rawStreams['additionalherodata']!)
    : null;
  const weaponSwap = rawStreams['wpnswp'] ? parseWeaponSwap(rawStreams['wpnswp']!) : null;
  const spellHotkeys = rawStreams['spellhotkeys']
    ? parseSpellHotkeys(rawStreams['spellhotkeys']!)
    : null;

  const parsedNames = new Set<string>([
    heroStreamName,
    'trans',
    'additionalherodata',
    'wpnswp',
    'spellhotkeys',
  ]);
  if (stashStreamName) {
    parsedNames.add(stashStreamName);
  }

  const preserveRawStreams: Record<string, Uint8Array> = {};
  for (const [name, data] of Object.entries(rawStreams)) {
    if (!parsedNames.has(name)) {
      preserveRawStreams[name] = data.slice();
    }
  }

  const hasSpSessionStreams = getSpSessionFileNames(archive).length > 0;

  return {
    fileName,
    heroStreamName,
    stashStreamName,
    hero,
    personalStash,
    sharedStash,
    additionalHeroData,
    weaponSwap,
    spellHotkeys,
    rawStreams,
    preserveRawStreams,
    unknownMpqEntries: [...archive.unknownEntries],
    hasSpSessionStreams,
  };
}

/**
 * Re-serialize all edited models, validate grids, optionally strip SP active session streams
 * (`game`, `perml*`, `templ*`), encode with TH4 SHA-0 codec, and pack a valid MPQ v1 archive.
 * Never mutates the input `save` object.
 */
export function exportSaveArchive(
  save: LoadedSave,
  opts: ExportSaveOptions = {},
): ExportSaveResult {
  const stripSpSession = opts.stripSpSession ?? save.hasSpSessionStreams;
  const validateGrids = opts.validateGrids ?? true;
  const catalogs = opts.catalogs ?? null;

  const heroCopy = cloneHero(save.hero);
  const personalStashCopy = save.personalStash ? clonePersonalStash(save.personalStash) : null;
  const sharedStashCopy = save.sharedStash ? cloneSharedStash(save.sharedStash) : null;

  if (validateGrids) {
    const getItemSize = catalogs ? (item: PkItem) => getItemGridSize(item, catalogs) : undefined;

    const invRes = rebuildGridValidation(
      heroCopy.invList,
      heroCopy.invGrid,
      GRID_SPECS.inv.cols,
      GRID_SPECS.inv.rows,
      {
        getItemSize,
        fixedCapacity: GRID_SPECS.inv.maxItems,
        activeCount: heroCopy.numInv,
      },
    );
    heroCopy.numInv = invRes.numItems;

    const sigilRes = rebuildGridValidation(
      heroCopy.sigilList,
      heroCopy.sigilGrid,
      GRID_SPECS.sigil.cols,
      GRID_SPECS.sigil.rows,
      {
        getItemSize,
        fixedCapacity: GRID_SPECS.sigil.maxItems,
        activeCount: heroCopy.numSigils,
      },
    );
    heroCopy.numSigils = sigilRes.numItems;

    if (personalStashCopy) {
      rebuildGridValidation(
        personalStashCopy.items,
        personalStashCopy.grid,
        GRID_SPECS.personalStash.cols,
        GRID_SPECS.personalStash.rows,
        { getItemSize },
      );
    }

    if (sharedStashCopy) {
      for (let p = 0; p < sharedStashCopy.pages.length; p++) {
        const page = sharedStashCopy.pages[p]!;
        if (page.items.length > 0 || page.grid.some((c) => c !== 0)) {
          rebuildGridValidation(
            page.items,
            page.grid,
            GRID_SPECS.sharedStashPage.cols,
            GRID_SPECS.sharedStashPage.rows,
            { getItemSize },
          );
        }
      }
    }
  }

  const plainStreams = new Map<string, Uint8Array>();

  // 1. Primary hero stream
  plainStreams.set(save.heroStreamName, serializeHero(heroCopy));

  // 2. Shared stash stream (if present)
  if (sharedStashCopy) {
    const stashName = save.stashStreamName ?? inferStashStreamName(save.heroStreamName);
    plainStreams.set(stashName, serializeSharedStash(sharedStashCopy));
  }

  // 3. Auxiliary hero streams
  if (personalStashCopy) {
    plainStreams.set('trans', serializePersonalStash(personalStashCopy));
  }
  if (save.additionalHeroData) {
    plainStreams.set('additionalherodata', serializeAdditionalHeroData(save.additionalHeroData));
  }
  if (save.weaponSwap) {
    plainStreams.set('wpnswp', serializeWeaponSwap(save.weaponSwap));
  }
  if (save.spellHotkeys) {
    plainStreams.set('spellhotkeys', serializeSpellHotkeys(save.spellHotkeys));
  }

  // 4. Preserved raw streams (stripping SP dungeon session streams when enabled)
  const strippedStreams: string[] = [];
  for (const [name, rawBytes] of Object.entries(save.preserveRawStreams)) {
    if (plainStreams.has(name)) {
      continue;
    }
    if (stripSpSession && isSpSessionFile(name)) {
      strippedStreams.push(name);
      continue;
    }
    plainStreams.set(name, rawBytes);
  }

  strippedStreams.sort();

  // 5. Codec-encode all streams and build Storm MPQ v1 archive
  const encodedStreams = new Map<string, Uint8Array>();
  const includedStreams: string[] = [];
  for (const [name, plain] of plainStreams.entries()) {
    encodedStreams.set(name, codecEncode(plain));
    includedStreams.push(name);
  }
  includedStreams.sort();

  const bytes = buildMpq(encodedStreams, {
    compress: true,
    unknownEntries: save.unknownMpqEntries,
  });

  return {
    bytes,
    fileName: save.fileName,
    strippedStreams,
    includedStreams,
  };
}

/**
 * Trigger a browser file download for an exported `.ssv` / `.msv` binary buffer.
 */
export function triggerSaveDownload(bytes: Uint8Array, fileName: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    throw new Error('triggerSaveDownload requires a browser DOM environment.');
  }
  const bufferCopy = bytes.slice().buffer;
  const blob = new Blob([bufferCopy], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ============================================================================
// Pure Immutable-Style Container Helpers (React State Safe)
// ============================================================================

/** Look up the `PkItem` referenced by `ref`, or `null` if out of range / container absent. */
export function getItemAtRef(save: LoadedSave, ref: SelectedItemRef): PkItem | null {
  switch (ref.container) {
    case 'invBody':
      return ref.index >= 0 && ref.index < save.hero.invBody.length
        ? (save.hero.invBody[ref.index] ?? null)
        : null;
    case 'invList':
      return ref.index >= 0 && ref.index < save.hero.numInv
        ? (save.hero.invList[ref.index] ?? null)
        : null;
    case 'spdList':
      return ref.index >= 0 && ref.index < save.hero.spdList.length
        ? (save.hero.spdList[ref.index] ?? null)
        : null;
    case 'sigilList':
      return ref.index >= 0 && ref.index < save.hero.numSigils
        ? (save.hero.sigilList[ref.index] ?? null)
        : null;
    case 'personalStash':
      return save.personalStash && ref.index >= 0 && ref.index < save.personalStash.items.length
        ? (save.personalStash.items[ref.index] ?? null)
        : null;
    case 'sharedStash': {
      const pageIdx = ref.stashPage ?? 0;
      const page = save.sharedStash?.pages[pageIdx];
      return page && ref.index >= 0 && ref.index < page.items.length
        ? (page.items[ref.index] ?? null)
        : null;
    }
    case 'weaponSwap':
      return save.weaponSwap && ref.index >= 0 && ref.index < save.weaponSwap.items.length
        ? (save.weaponSwap.items[ref.index] ?? null)
        : null;
    default:
      return null;
  }
}

/**
 * Immutably replace the item at `ref` with a cloned `nextItem`.
 * Automatically recalculates `hero.gold` if an `invList` or `spdList` item changed.
 */
export function updateItemAtRef(
  save: LoadedSave,
  ref: SelectedItemRef,
  nextItem: PkItem,
): LoadedSave {
  const itemCopy = clonePkItem(nextItem);

  switch (ref.container) {
    case 'invBody': {
      if (ref.index < 0 || ref.index >= save.hero.invBody.length) return save;
      const hero = cloneHero(save.hero);
      hero.invBody[ref.index] = itemCopy;
      return { ...save, hero };
    }
    case 'invList': {
      if (ref.index < 0 || ref.index >= save.hero.numInv) return save;
      const hero = cloneHero(save.hero);
      hero.invList[ref.index] = itemCopy;
      recalculateHeroGoldFromPiles(hero);
      return { ...save, hero };
    }
    case 'spdList': {
      if (ref.index < 0 || ref.index >= save.hero.spdList.length) return save;
      const hero = cloneHero(save.hero);
      hero.spdList[ref.index] = itemCopy;
      recalculateHeroGoldFromPiles(hero);
      return { ...save, hero };
    }
    case 'sigilList': {
      if (ref.index < 0 || ref.index >= save.hero.numSigils) return save;
      const hero = cloneHero(save.hero);
      hero.sigilList[ref.index] = itemCopy;
      return { ...save, hero };
    }
    case 'personalStash': {
      if (!save.personalStash || ref.index < 0 || ref.index >= save.personalStash.items.length) {
        return save;
      }
      const personalStash = clonePersonalStash(save.personalStash);
      personalStash.items[ref.index] = itemCopy;
      return { ...save, personalStash };
    }
    case 'sharedStash': {
      const pageIdx = ref.stashPage ?? 0;
      const origPage = save.sharedStash?.pages[pageIdx];
      if (!save.sharedStash || !origPage || ref.index < 0 || ref.index >= origPage.items.length) {
        return save;
      }
      const pages = [...save.sharedStash.pages];
      const nextPage = cloneSharedStashPage(origPage);
      nextPage.items[ref.index] = itemCopy;
      pages[pageIdx] = nextPage;
      return {
        ...save,
        sharedStash: { ...save.sharedStash, pages },
      };
    }
    case 'weaponSwap': {
      if (!save.weaponSwap || ref.index < 0 || ref.index >= save.weaponSwap.items.length) {
        return save;
      }
      const weaponSwap = cloneWeaponSwap(save.weaponSwap);
      weaponSwap.items[ref.index] = itemCopy;
      return { ...save, weaponSwap };
    }
    default:
      return save;
  }
}

/**
 * Immutably delete the item at `ref`:
 * - Grid containers (`invList`, `sigilList`, `personalStash`, `sharedStash`) compact via `removeItemFromListAndGrid`.
 * - Fixed-slot containers (`invBody`, `spdList`, `weaponSwap`) write `createEmptyPkItem()`.
 * - Recalculates `hero.gold` when deleting from `invList` or `spdList`.
 */
export function deleteItemAtRef(save: LoadedSave, ref: SelectedItemRef): LoadedSave {
  switch (ref.container) {
    case 'invBody': {
      if (ref.index < 0 || ref.index >= save.hero.invBody.length) return save;
      const hero = cloneHero(save.hero);
      hero.invBody[ref.index] = createEmptyPkItem();
      return { ...save, hero };
    }
    case 'spdList': {
      if (ref.index < 0 || ref.index >= save.hero.spdList.length) return save;
      const hero = cloneHero(save.hero);
      hero.spdList[ref.index] = createEmptyPkItem();
      recalculateHeroGoldFromPiles(hero);
      return { ...save, hero };
    }
    case 'weaponSwap': {
      if (!save.weaponSwap || ref.index < 0 || ref.index >= save.weaponSwap.items.length) {
        return save;
      }
      const weaponSwap = cloneWeaponSwap(save.weaponSwap);
      weaponSwap.items[ref.index] = createEmptyPkItem();
      return { ...save, weaponSwap };
    }
    case 'invList': {
      if (ref.index < 0 || ref.index >= save.hero.numInv) return save;
      const hero = cloneHero(save.hero);
      hero.numInv = removeItemFromListAndGrid(
        hero.invList,
        hero.invGrid,
        ref.index,
        GRID_SPECS.inv.maxItems,
        hero.numInv,
      );
      recalculateHeroGoldFromPiles(hero);
      return { ...save, hero };
    }
    case 'sigilList': {
      if (ref.index < 0 || ref.index >= save.hero.numSigils) return save;
      const hero = cloneHero(save.hero);
      hero.numSigils = removeItemFromListAndGrid(
        hero.sigilList,
        hero.sigilGrid,
        ref.index,
        GRID_SPECS.sigil.maxItems,
        hero.numSigils,
      );
      return { ...save, hero };
    }
    case 'personalStash': {
      if (!save.personalStash || ref.index < 0 || ref.index >= save.personalStash.items.length) {
        return save;
      }
      const personalStash = clonePersonalStash(save.personalStash);
      removeItemFromListAndGrid(personalStash.items, personalStash.grid, ref.index);
      return { ...save, personalStash };
    }
    case 'sharedStash': {
      const pageIdx = ref.stashPage ?? 0;
      const origPage = save.sharedStash?.pages[pageIdx];
      if (!save.sharedStash || !origPage || ref.index < 0 || ref.index >= origPage.items.length) {
        return save;
      }
      const pages = [...save.sharedStash.pages];
      const nextPage = cloneSharedStashPage(origPage);
      removeItemFromListAndGrid(nextPage.items, nextPage.grid, ref.index);
      pages[pageIdx] = nextPage;
      return {
        ...save,
        sharedStash: { ...save.sharedStash, pages },
      };
    }
    default:
      return save;
  }
}

/**
 * Immutably spawn/insert `item` into the first free slot of `target` (`invList`, `sigilList`,
 * `personalStash`, `sharedStash`, or `spdList`). Auto-initializes missing stash models cleanly
 * and syncs `hero.gold` when placing gold piles into inventory or belt.
 */
export function spawnItemIntoSave(
  save: LoadedSave,
  target: SpawnTargetContainer,
  item: PkItem,
  catalogs: GameCatalogs | null,
  stashPage = 0,
): SpawnItemResult {
  const itemCopy = clonePkItem(item);
  const { w, h } = getItemGridSize(itemCopy, catalogs);

  switch (target) {
    case 'invList': {
      const hero = cloneHero(save.hero);
      const res = addItemToListAndGrid(
        hero.invList,
        hero.invGrid,
        GRID_SPECS.inv.cols,
        GRID_SPECS.inv.rows,
        itemCopy,
        w,
        h,
        { fixedCapacity: GRID_SPECS.inv.maxItems, currentCount: hero.numInv },
      );
      if (!res.placed) {
        return {
          save,
          placed: false,
          ref: null,
          error: `No free ${w}×${h} slot in backpack (Inventory).`,
        };
      }
      hero.numInv = res.newCount;
      if (isGoldPkItem(itemCopy)) {
        recalculateHeroGoldFromPiles(hero);
      }
      return {
        save: { ...save, hero },
        placed: true,
        ref: { container: 'invList', index: res.listIndex },
      };
    }

    case 'sigilList': {
      const hero = cloneHero(save.hero);
      const res = addItemToListAndGrid(
        hero.sigilList,
        hero.sigilGrid,
        GRID_SPECS.sigil.cols,
        GRID_SPECS.sigil.rows,
        itemCopy,
        w,
        h,
        { fixedCapacity: GRID_SPECS.sigil.maxItems, currentCount: hero.numSigils },
      );
      if (!res.placed) {
        return {
          save,
          placed: false,
          ref: null,
          error: `No free ${w}×${h} slot in Sigil Bag.`,
        };
      }
      hero.numSigils = res.newCount;
      return {
        save: { ...save, hero },
        placed: true,
        ref: { container: 'sigilList', index: res.listIndex },
      };
    }

    case 'spdList': {
      const hero = cloneHero(save.hero);
      const freeSlot = hero.spdList.findIndex((slot) => isEmptyPkItem(slot));
      if (freeSlot === -1) {
        return {
          save,
          placed: false,
          ref: null,
          error: 'No empty slot in Belt (SpdList).',
        };
      }
      hero.spdList[freeSlot] = itemCopy;
      if (isGoldPkItem(itemCopy)) {
        recalculateHeroGoldFromPiles(hero);
      }
      return {
        save: { ...save, hero },
        placed: true,
        ref: { container: 'spdList', index: freeSlot },
      };
    }

    case 'personalStash': {
      const personalStash = save.personalStash
        ? clonePersonalStash(save.personalStash)
        : createEmptyPersonalStash();
      const res = addItemToListAndGrid(
        personalStash.items,
        personalStash.grid,
        GRID_SPECS.personalStash.cols,
        GRID_SPECS.personalStash.rows,
        itemCopy,
        w,
        h,
      );
      if (!res.placed) {
        return {
          save,
          placed: false,
          ref: null,
          error: `No free ${w}×${h} slot in Personal Stash (10×5).`,
        };
      }
      return {
        save: { ...save, personalStash },
        placed: true,
        ref: { container: 'personalStash', index: res.listIndex },
      };
    }

    case 'sharedStash': {
      if (stashPage < 0 || stashPage >= SHARED_STASH_PAGE_COUNT) {
        return {
          save,
          placed: false,
          ref: null,
          error: `Invalid Shared Stash page ${stashPage} (expected 0..${SHARED_STASH_PAGE_COUNT - 1}).`,
        };
      }
      const baseStash = save.sharedStash ?? createEmptySharedStash();
      const pages = [...baseStash.pages];
      const nextPage = cloneSharedStashPage(pages[stashPage]!);
      const res = addItemToListAndGrid(
        nextPage.items,
        nextPage.grid,
        GRID_SPECS.sharedStashPage.cols,
        GRID_SPECS.sharedStashPage.rows,
        itemCopy,
        w,
        h,
      );
      if (!res.placed) {
        return {
          save,
          placed: false,
          ref: null,
          error: `No free ${w}×${h} slot on Shared Stash tab ${stashPage + 1}.`,
        };
      }
      pages[stashPage] = nextPage;
      const stashStreamName = save.stashStreamName ?? inferStashStreamName(save.heroStreamName);
      return {
        save: {
          ...save,
          stashStreamName,
          sharedStash: { ...baseStash, pages },
        },
        placed: true,
        ref: { container: 'sharedStash', index: res.listIndex, stashPage },
      };
    }

    default:
      return { save, placed: false, ref: null, error: 'Unsupported spawn target.' };
  }
}

/**
 * Immutably move an existing item inside a 2D grid container (`invList`, `sigilList`,
 * `personalStash`, or `sharedStash`) to top-left `(destCol, destRow)`.
 * Allows overlapping the item's own previous cells (`ignoreItemId`).
 */
export function moveItemInGridContainer(
  save: LoadedSave,
  container: GridContainerKind,
  index: number,
  destCol: number,
  destRow: number,
  catalogs: GameCatalogs | null,
  stashPage = 0,
): MoveItemResult {
  const itemId = index + 1;

  const resolveSize = (
    item: PkItem,
    grid: readonly number[],
    cols: number,
    rows: number,
  ): { w: number; h: number } => {
    if (catalogs) {
      return getItemGridSize(item, catalogs);
    }
    const fp = getItemFootprintInGrid(grid, cols, rows, itemId);
    return fp ? { w: fp.w, h: fp.h } : { w: 1, h: 1 };
  };

  switch (container) {
    case 'invList': {
      if (index < 0 || index >= save.hero.numInv) return { save, moved: false };
      const item = save.hero.invList[index];
      if (!item || isEmptyPkItem(item)) return { save, moved: false };
      const { cols, rows } = GRID_SPECS.inv;
      const { w, h } = resolveSize(item, save.hero.invGrid, cols, rows);
      if (!canPlaceInGrid(save.hero.invGrid, cols, rows, destCol, destRow, w, h, itemId)) {
        return { save, moved: false };
      }
      const hero = cloneHero(save.hero);
      removeItemFromGrid(hero.invGrid, itemId);
      placeItemInGrid(hero.invGrid, cols, rows, itemId, destCol, destRow, w, h);
      return { save: { ...save, hero }, moved: true };
    }

    case 'sigilList': {
      if (index < 0 || index >= save.hero.numSigils) return { save, moved: false };
      const item = save.hero.sigilList[index];
      if (!item || isEmptyPkItem(item)) return { save, moved: false };
      const { cols, rows } = GRID_SPECS.sigil;
      const { w, h } = resolveSize(item, save.hero.sigilGrid, cols, rows);
      if (!canPlaceInGrid(save.hero.sigilGrid, cols, rows, destCol, destRow, w, h, itemId)) {
        return { save, moved: false };
      }
      const hero = cloneHero(save.hero);
      removeItemFromGrid(hero.sigilGrid, itemId);
      placeItemInGrid(hero.sigilGrid, cols, rows, itemId, destCol, destRow, w, h);
      return { save: { ...save, hero }, moved: true };
    }

    case 'personalStash': {
      if (!save.personalStash || index < 0 || index >= save.personalStash.items.length) {
        return { save, moved: false };
      }
      const item = save.personalStash.items[index];
      if (!item || isEmptyPkItem(item)) return { save, moved: false };
      const { cols, rows } = GRID_SPECS.personalStash;
      const { w, h } = resolveSize(item, save.personalStash.grid, cols, rows);
      if (!canPlaceInGrid(save.personalStash.grid, cols, rows, destCol, destRow, w, h, itemId)) {
        return { save, moved: false };
      }
      const personalStash = clonePersonalStash(save.personalStash);
      removeItemFromGrid(personalStash.grid, itemId);
      placeItemInGrid(personalStash.grid, cols, rows, itemId, destCol, destRow, w, h);
      return { save: { ...save, personalStash }, moved: true };
    }

    case 'sharedStash': {
      const origPage = save.sharedStash?.pages[stashPage];
      if (!save.sharedStash || !origPage || index < 0 || index >= origPage.items.length) {
        return { save, moved: false };
      }
      const item = origPage.items[index];
      if (!item || isEmptyPkItem(item)) return { save, moved: false };
      const { cols, rows } = GRID_SPECS.sharedStashPage;
      const { w, h } = resolveSize(item, origPage.grid, cols, rows);
      if (!canPlaceInGrid(origPage.grid, cols, rows, destCol, destRow, w, h, itemId)) {
        return { save, moved: false };
      }
      const pages = [...save.sharedStash.pages];
      const nextPage = cloneSharedStashPage(origPage);
      removeItemFromGrid(nextPage.grid, itemId);
      placeItemInGrid(nextPage.grid, cols, rows, itemId, destCol, destRow, w, h);
      pages[stashPage] = nextPage;
      return {
        save: {
          ...save,
          sharedStash: { ...save.sharedStash, pages },
        },
        moved: true,
      };
    }

    default:
      return { save, moved: false };
  }
}

/** Immutably equip a cloned `item` directly into `hero.invBody[slotIndex]` (`0..16`). */
export function equipItemToBodySlot(
  save: LoadedSave,
  slotIndex: number,
  item: PkItem,
): LoadedSave {
  if (slotIndex < 0 || slotIndex >= INVBODY_COUNT) {
    throw new RangeError(`equipItemToBodySlot: slotIndex ${slotIndex} out of range (0..16)`);
  }
  const hero = cloneHero(save.hero);
  hero.invBody[slotIndex] = clonePkItem(item);
  return { ...save, hero };
}

/**
 * Duplicate the item at `ref` with a brand-new `iSeed`, placing the clone into the same
 * container (or into `'invList'` when cloning from `'invBody'` or `'weaponSwap'`).
 */
export function cloneItemAtRef(
  save: LoadedSave,
  ref: SelectedItemRef,
  catalogs: GameCatalogs | null,
): SpawnItemResult {
  const original = getItemAtRef(save, ref);
  if (!original || isEmptyPkItem(original)) {
    return {
      save,
      placed: false,
      ref: null,
      error: 'Cannot clone an empty or missing item slot.',
    };
  }

  const copy = clonePkItem(original);
  copy.iSeed = generateItemSeed();
  copy.rawBytes = undefined;

  const target: SpawnTargetContainer =
    ref.container === 'invBody' || ref.container === 'weaponSwap' ? 'invList' : ref.container;

  return spawnItemIntoSave(save, target, copy, catalogs, ref.stashPage ?? 0);
}

/**
 * Atomically transfer an item from `fromRef` (any container) into the first free slot of `target`
 * (`invList`, `sigilList`, `personalStash`, `sharedStash`, or `spdList`).
 *
 * Rolls back cleanly (returning original `save` untouched) if source is empty, target matches source,
 * or destination has no free space. Automatically synchronizes `hero.gold` when transferring gold piles.
 */
export function transferItemBetweenContainers(
  save: LoadedSave,
  fromRef: SelectedItemRef,
  target: SpawnTargetContainer,
  catalogs: GameCatalogs | null,
  targetStashPage = 0,
): TransferItemResult {
  if (
    fromRef.container === target &&
    (target !== 'sharedStash' || (fromRef.stashPage ?? 0) === targetStashPage)
  ) {
    return {
      save,
      transferred: false,
      ref: null,
      error: 'Source and destination container are the same.',
    };
  }

  const sourceItem = getItemAtRef(save, fromRef);
  if (!sourceItem || isEmptyPkItem(sourceItem)) {
    return {
      save,
      transferred: false,
      ref: null,
      error: 'Source slot is empty.',
    };
  }

  const spawned = spawnItemIntoSave(
    save,
    target,
    clonePkItem(sourceItem),
    catalogs,
    targetStashPage,
  );
  if (!spawned.placed || !spawned.ref) {
    return {
      save,
      transferred: false,
      ref: null,
      error: spawned.error ?? 'Destination container is full.',
    };
  }

  const finalSave = deleteItemAtRef(spawned.save, fromRef);
  return {
    save: finalSave,
    transferred: true,
    ref: spawned.ref,
  };
}

function resolveDraggedItemSize(
  save: LoadedSave,
  fromRef: SelectedItemRef,
  sourceItem: PkItem,
  catalogs: GameCatalogs | null,
): { w: number; h: number } {
  if (catalogs) {
    return getItemGridSize(sourceItem, catalogs);
  }
  const itemId = fromRef.index + 1;
  switch (fromRef.container) {
    case 'invList': {
      const fp = getItemFootprintInGrid(
        save.hero.invGrid,
        GRID_SPECS.inv.cols,
        GRID_SPECS.inv.rows,
        itemId,
      );
      return fp ? { w: fp.w, h: fp.h } : { w: 1, h: 1 };
    }
    case 'sigilList': {
      const fp = getItemFootprintInGrid(
        save.hero.sigilGrid,
        GRID_SPECS.sigil.cols,
        GRID_SPECS.sigil.rows,
        itemId,
      );
      return fp ? { w: fp.w, h: fp.h } : { w: 1, h: 1 };
    }
    case 'personalStash': {
      const fp = save.personalStash
        ? getItemFootprintInGrid(
            save.personalStash.grid,
            GRID_SPECS.personalStash.cols,
            GRID_SPECS.personalStash.rows,
            itemId,
          )
        : null;
      return fp ? { w: fp.w, h: fp.h } : { w: 1, h: 1 };
    }
    case 'sharedStash': {
      const page = save.sharedStash?.pages[fromRef.stashPage ?? 0];
      const fp = page
        ? getItemFootprintInGrid(
            page.grid,
            GRID_SPECS.sharedStashPage.cols,
            GRID_SPECS.sharedStashPage.rows,
            itemId,
          )
        : null;
      return fp ? { w: fp.w, h: fp.h } : { w: 1, h: 1 };
    }
    default:
      return { w: 1, h: 1 };
  }
}

/**
 * Place a dragged item from `fromRef` onto exact top-left cell `(destCol, destRow)` in `destContainer`.
 * - Same container (+ same stash page): delegates to `moveItemInGridContainer` (allowing self-overlap).
 * - Cross-container (e.g. Paperdoll / Belt / Personal Stash / Shared Stash -> exact grid cell):
 *   atomically validates `canPlaceInGrid` at `(destCol, destRow)`, inserts with bottom-left `+id`
 *   anchor, removes from `fromRef`, and syncs `hero.gold`.
 */
export function placeDraggedItemInContainer(
  save: LoadedSave,
  fromRef: SelectedItemRef,
  destContainer: GridContainerKind,
  destCol: number,
  destRow: number,
  catalogs: GameCatalogs | null,
  destStashPage = 0,
): DragPlaceResult {
  const isSameContainer =
    fromRef.container === destContainer &&
    (destContainer !== 'sharedStash' || (fromRef.stashPage ?? 0) === destStashPage);

  if (isSameContainer) {
    const movedRes = moveItemInGridContainer(
      save,
      destContainer,
      fromRef.index,
      destCol,
      destRow,
      catalogs,
      destStashPage,
    );
    if (!movedRes.moved) {
      return {
        save,
        moved: false,
        ref: null,
        error: 'Target cells are occupied or out of bounds.',
      };
    }
    return {
      save: movedRes.save,
      moved: true,
      ref: fromRef,
    };
  }

  const sourceItem = getItemAtRef(save, fromRef);
  if (!sourceItem || isEmptyPkItem(sourceItem)) {
    return {
      save,
      moved: false,
      ref: null,
      error: 'Source slot is empty.',
    };
  }

  const { w, h } = resolveDraggedItemSize(save, fromRef, sourceItem, catalogs);
  const itemCopy = clonePkItem(sourceItem);
  let afterInsert: LoadedSave;
  let newRef: SelectedItemRef;

  switch (destContainer) {
    case 'invList': {
      const { cols, rows, maxItems } = GRID_SPECS.inv;
      if (
        save.hero.numInv >= maxItems ||
        !canPlaceInGrid(save.hero.invGrid, cols, rows, destCol, destRow, w, h)
      ) {
        return {
          save,
          moved: false,
          ref: null,
          error: 'Target cells are occupied or out of bounds.',
        };
      }
      const hero = cloneHero(save.hero);
      const res = addItemToListAndGrid(hero.invList, hero.invGrid, cols, rows, itemCopy, w, h, {
        preferredPos: { col: destCol, row: destRow },
        fixedCapacity: maxItems,
        currentCount: hero.numInv,
      });
      if (!res.placed) {
        return {
          save,
          moved: false,
          ref: null,
          error: 'Target cells are occupied or out of bounds.',
        };
      }
      hero.numInv = res.newCount;
      if (isGoldPkItem(itemCopy)) {
        recalculateHeroGoldFromPiles(hero);
      }
      afterInsert = { ...save, hero };
      newRef = { container: 'invList', index: res.listIndex };
      break;
    }

    case 'sigilList': {
      const { cols, rows, maxItems } = GRID_SPECS.sigil;
      if (
        save.hero.numSigils >= maxItems ||
        !canPlaceInGrid(save.hero.sigilGrid, cols, rows, destCol, destRow, w, h)
      ) {
        return {
          save,
          moved: false,
          ref: null,
          error: 'Target cells are occupied or out of bounds.',
        };
      }
      const hero = cloneHero(save.hero);
      const res = addItemToListAndGrid(
        hero.sigilList,
        hero.sigilGrid,
        cols,
        rows,
        itemCopy,
        w,
        h,
        {
          preferredPos: { col: destCol, row: destRow },
          fixedCapacity: maxItems,
          currentCount: hero.numSigils,
        },
      );
      if (!res.placed) {
        return {
          save,
          moved: false,
          ref: null,
          error: 'Target cells are occupied or out of bounds.',
        };
      }
      hero.numSigils = res.newCount;
      afterInsert = { ...save, hero };
      newRef = { container: 'sigilList', index: res.listIndex };
      break;
    }

    case 'personalStash': {
      const { cols, rows, maxItems } = GRID_SPECS.personalStash;
      const baseStash = save.personalStash ?? createEmptyPersonalStash();
      if (
        baseStash.items.length >= maxItems ||
        !canPlaceInGrid(baseStash.grid, cols, rows, destCol, destRow, w, h)
      ) {
        return {
          save,
          moved: false,
          ref: null,
          error: 'Target cells are occupied or out of bounds.',
        };
      }
      const personalStash = clonePersonalStash(baseStash);
      const res = addItemToListAndGrid(
        personalStash.items,
        personalStash.grid,
        cols,
        rows,
        itemCopy,
        w,
        h,
        { preferredPos: { col: destCol, row: destRow } },
      );
      if (!res.placed) {
        return {
          save,
          moved: false,
          ref: null,
          error: 'Target cells are occupied or out of bounds.',
        };
      }
      afterInsert = { ...save, personalStash };
      newRef = { container: 'personalStash', index: res.listIndex };
      break;
    }

    case 'sharedStash': {
      if (destStashPage < 0 || destStashPage >= SHARED_STASH_PAGE_COUNT) {
        return {
          save,
          moved: false,
          ref: null,
          error: `Invalid Shared Stash page ${destStashPage} (expected 0..${SHARED_STASH_PAGE_COUNT - 1}).`,
        };
      }
      const { cols, rows, maxItems } = GRID_SPECS.sharedStashPage;
      const baseStash = save.sharedStash ?? createEmptySharedStash();
      const origPage = baseStash.pages[destStashPage]!;
      if (
        origPage.items.length >= maxItems ||
        !canPlaceInGrid(origPage.grid, cols, rows, destCol, destRow, w, h)
      ) {
        return {
          save,
          moved: false,
          ref: null,
          error: 'Target cells are occupied or out of bounds.',
        };
      }
      const pages = [...baseStash.pages];
      const nextPage = cloneSharedStashPage(origPage);
      const res = addItemToListAndGrid(
        nextPage.items,
        nextPage.grid,
        cols,
        rows,
        itemCopy,
        w,
        h,
        { preferredPos: { col: destCol, row: destRow } },
      );
      if (!res.placed) {
        return {
          save,
          moved: false,
          ref: null,
          error: 'Target cells are occupied or out of bounds.',
        };
      }
      pages[destStashPage] = nextPage;
      const stashStreamName = save.stashStreamName ?? inferStashStreamName(save.heroStreamName);
      afterInsert = {
        ...save,
        stashStreamName,
        sharedStash: { ...baseStash, pages },
      };
      newRef = { container: 'sharedStash', index: res.listIndex, stashPage: destStashPage };
      break;
    }

    default:
      return {
        save,
        moved: false,
        ref: null,
        error: 'Unsupported destination container.',
      };
  }

  const finalSave = deleteItemAtRef(afterInsert, fromRef);
  return {
    save: finalSave,
    moved: true,
    ref: newRef,
  };
}

/** Rarity priority order for auto-sort: Set → Unique → Rare → Magic → Crafted → Normal → Sigil → Gem → Gold. */
function getAutoSortPriority(info: ItemDisplayInfo): number {
  if (info.isGold) return 8;
  if (info.isGem) return 7;
  if (info.isSigil) return 6;
  if (info.isSet) return 0;
  if (info.isUnique) return 1;
  if (info.isCrafted) return 4;
  if (info.rarity === 'rare') return 2;
  if (info.rarity === 'magic') return 3;
  return 5;
}

function makeSortKeyResolver(
  items: readonly PkItem[],
  grid: readonly number[],
  cols: number,
  rows: number,
  activeCount: number,
  catalogs: GameCatalogs | null,
): (item: PkItem) => GridSortKey {
  const fallbackSizes = new Map<PkItem, { w: number; h: number }>();
  if (!catalogs) {
    for (let i = 0; i < activeCount; i++) {
      const it = items[i];
      if (!it || isEmptyPkItem(it)) continue;
      const fp = getItemFootprintInGrid(grid, cols, rows, i + 1);
      if (fp) {
        fallbackSizes.set(it, { w: fp.w, h: fp.h });
      }
    }
  }

  return (item: PkItem): GridSortKey => {
    const info = describeItem(item, catalogs);
    const size = catalogs
      ? getItemGridSize(item, catalogs)
      : (fallbackSizes.get(item) ?? { w: info.w, h: info.h });
    return {
      w: size.w,
      h: size.h,
      priority: getAutoSortPriority(info),
      name: info.name,
    };
  };
}

/**
 * Immutably auto-sort and tightly repack all items in a grid container
 * (`invList`, `sigilList`, `personalStash`, or `sharedStash` page) using exact TH4
 * bottom-left `+id` anchors and rarity priority (`Set → Unique → Rare → Magic → Crafted → Normal → Sigil → Gem → Gold`).
 */
export function autoSortSaveContainer(
  save: LoadedSave,
  container: GridContainerKind,
  catalogs: GameCatalogs | null,
  stashPage = 0,
): AutoSortSaveResult {
  switch (container) {
    case 'invList': {
      const hero = cloneHero(save.hero);
      const { cols, rows, maxItems } = GRID_SPECS.inv;
      const getKey = makeSortKeyResolver(hero.invList, hero.invGrid, cols, rows, hero.numInv, catalogs);
      const res = autoSortGrid(hero.invList, hero.invGrid, cols, rows, getKey, {
        fixedCapacity: maxItems,
        activeCount: hero.numInv,
      });
      if (!res.sorted) {
        return { save, sorted: false, error: 'Could not repack all Backpack items cleanly.' };
      }
      hero.numInv = res.numItems;
      return { save: { ...save, hero }, sorted: true };
    }

    case 'sigilList': {
      const hero = cloneHero(save.hero);
      const { cols, rows, maxItems } = GRID_SPECS.sigil;
      const getKey = makeSortKeyResolver(
        hero.sigilList,
        hero.sigilGrid,
        cols,
        rows,
        hero.numSigils,
        catalogs,
      );
      const res = autoSortGrid(hero.sigilList, hero.sigilGrid, cols, rows, getKey, {
        fixedCapacity: maxItems,
        activeCount: hero.numSigils,
      });
      if (!res.sorted) {
        return { save, sorted: false, error: 'Could not repack all Sigil Bag items cleanly.' };
      }
      hero.numSigils = res.numItems;
      return { save: { ...save, hero }, sorted: true };
    }

    case 'personalStash': {
      if (!save.personalStash) {
        return { save, sorted: false, error: 'Personal Stash is not present in this save.' };
      }
      const personalStash = clonePersonalStash(save.personalStash);
      const { cols, rows } = GRID_SPECS.personalStash;
      const getKey = makeSortKeyResolver(
        personalStash.items,
        personalStash.grid,
        cols,
        rows,
        personalStash.items.length,
        catalogs,
      );
      const res = autoSortGrid(personalStash.items, personalStash.grid, cols, rows, getKey);
      if (!res.sorted) {
        return { save, sorted: false, error: 'Could not repack all Personal Stash items cleanly.' };
      }
      return { save: { ...save, personalStash }, sorted: true };
    }

    case 'sharedStash': {
      if (!save.sharedStash || stashPage < 0 || stashPage >= SHARED_STASH_PAGE_COUNT) {
        return { save, sorted: false, error: `Shared Stash tab ${stashPage + 1} is not available.` };
      }
      const origPage = save.sharedStash.pages[stashPage]!;
      const nextPage = cloneSharedStashPage(origPage);
      const { cols, rows } = GRID_SPECS.sharedStashPage;
      const getKey = makeSortKeyResolver(
        nextPage.items,
        nextPage.grid,
        cols,
        rows,
        nextPage.items.length,
        catalogs,
      );
      const res = autoSortGrid(nextPage.items, nextPage.grid, cols, rows, getKey);
      if (!res.sorted) {
        return {
          save,
          sorted: false,
          error: `Could not repack all items on Shared Stash tab ${stashPage + 1}.`,
        };
      }
      const pages = [...save.sharedStash.pages];
      pages[stashPage] = nextPage;
      return {
        save: {
          ...save,
          sharedStash: { ...save.sharedStash, pages },
        },
        sorted: true,
      };
    }

    default:
      return { save, sorted: false, error: 'Unsupported container for auto-sort.' };
  }
}

// ============================================================================
// Batch Armory Maintenance & Global Save Search Helpers
// ============================================================================

export interface SaveMaintenanceStats {
  readonly unidentifiedCount: number;
  readonly damagedCount: number;
  readonly depletedChargesCount: number;
  readonly totalItems: number;
}

export interface IdentifyAllResult {
  readonly save: LoadedSave;
  readonly identifiedCount: number;
}

export interface RepairAllResult {
  readonly save: LoadedSave;
  readonly repairedCount: number;
  readonly rechargedCount: number;
}

function isIdentifiableItem(item: PkItem): boolean {
  if (isEmptyPkItem(item) || isGoldPkItem(item) || isGemItemId(item.wIndx)) {
    return false;
  }
  return !getItemIdentified(item);
}

function isRepairableItem(item: PkItem): boolean {
  if (isEmptyPkItem(item) || isGoldPkItem(item)) return false;
  return item.iMaxDur > 0 && item.iDurability < item.iMaxDur;
}

function isRechargeableItem(item: PkItem): boolean {
  if (isEmptyPkItem(item) || isGoldPkItem(item)) return false;
  return item.iMaxCharges > 0 && item.iCharges < item.iMaxCharges;
}

function forEachSaveItem(
  save: LoadedSave,
  visitor: (item: PkItem, ref: SelectedItemRef) => void,
): void {
  const { hero } = save;
  for (let i = 0; i < hero.invBody.length; i++) {
    const it = hero.invBody[i];
    if (it && !isEmptyPkItem(it)) {
      visitor(it, { container: 'invBody', index: i });
    }
  }
  if (save.weaponSwap) {
    for (let i = 0; i < save.weaponSwap.items.length; i++) {
      const it = save.weaponSwap.items[i];
      if (it && !isEmptyPkItem(it)) {
        visitor(it, { container: 'weaponSwap', index: i });
      }
    }
  }
  for (let i = 0; i < hero.numInv; i++) {
    const it = hero.invList[i];
    if (it && !isEmptyPkItem(it)) {
      visitor(it, { container: 'invList', index: i });
    }
  }
  for (let i = 0; i < hero.spdList.length; i++) {
    const it = hero.spdList[i];
    if (it && !isEmptyPkItem(it)) {
      visitor(it, { container: 'spdList', index: i });
    }
  }
  for (let i = 0; i < hero.numSigils; i++) {
    const it = hero.sigilList[i];
    if (it && !isEmptyPkItem(it)) {
      visitor(it, { container: 'sigilList', index: i });
    }
  }
  if (save.personalStash) {
    for (let i = 0; i < save.personalStash.items.length; i++) {
      const it = save.personalStash.items[i];
      if (it && !isEmptyPkItem(it)) {
        visitor(it, { container: 'personalStash', index: i });
      }
    }
  }
  if (save.sharedStash) {
    for (let pageIdx = 0; pageIdx < save.sharedStash.pages.length; pageIdx++) {
      const page = save.sharedStash.pages[pageIdx];
      if (!page) continue;
      for (let i = 0; i < page.items.length; i++) {
        const it = page.items[i];
        if (it && !isEmptyPkItem(it)) {
          visitor(it, { container: 'sharedStash', index: i, stashPage: pageIdx });
        }
      }
    }
  }
}

/** Count unidentified, damaged, depleted-charge, and total non-empty items across the entire save. */
export function countSaveMaintenanceStats(save: LoadedSave): SaveMaintenanceStats {
  let unidentifiedCount = 0;
  let damagedCount = 0;
  let depletedChargesCount = 0;
  let totalItems = 0;

  forEachSaveItem(save, (item) => {
    totalItems++;
    if (isIdentifiableItem(item)) unidentifiedCount++;
    if (isRepairableItem(item)) damagedCount++;
    if (isRechargeableItem(item)) depletedChargesCount++;
  });

  return { unidentifiedCount, damagedCount, depletedChargesCount, totalItems };
}

function mapAllSaveItems(
  save: LoadedSave,
  transform: (item: PkItem) => PkItem | null,
): LoadedSave {
  let heroChanged = false;
  let nextHero = save.hero;

  const ensureHero = (): HeroData => {
    if (!heroChanged) {
      nextHero = cloneHero(save.hero);
      heroChanged = true;
    }
    return nextHero;
  };

  for (let i = 0; i < save.hero.invBody.length; i++) {
    const it = save.hero.invBody[i];
    if (!it || isEmptyPkItem(it)) continue;
    const updated = transform(it);
    if (updated) ensureHero().invBody[i] = updated;
  }
  for (let i = 0; i < save.hero.numInv; i++) {
    const it = save.hero.invList[i];
    if (!it || isEmptyPkItem(it)) continue;
    const updated = transform(it);
    if (updated) ensureHero().invList[i] = updated;
  }
  for (let i = 0; i < save.hero.spdList.length; i++) {
    const it = save.hero.spdList[i];
    if (!it || isEmptyPkItem(it)) continue;
    const updated = transform(it);
    if (updated) ensureHero().spdList[i] = updated;
  }
  for (let i = 0; i < save.hero.numSigils; i++) {
    const it = save.hero.sigilList[i];
    if (!it || isEmptyPkItem(it)) continue;
    const updated = transform(it);
    if (updated) ensureHero().sigilList[i] = updated;
  }

  let nextWeaponSwap = save.weaponSwap;
  if (save.weaponSwap) {
    let swapChanged = false;
    let swapItems: [PkItem, PkItem, PkItem, PkItem] = save.weaponSwap.items;
    for (let i = 0; i < save.weaponSwap.items.length; i++) {
      const it = save.weaponSwap.items[i];
      if (!it || isEmptyPkItem(it)) continue;
      const updated = transform(it);
      if (updated) {
        if (!swapChanged) {
          const src = save.weaponSwap.items;
          swapItems = [
            clonePkItem(src[0]),
            clonePkItem(src[1]),
            clonePkItem(src[2]),
            clonePkItem(src[3]),
          ];
          swapChanged = true;
        }
        swapItems[i] = updated;
      }
    }
    if (swapChanged) {
      nextWeaponSwap = { ...save.weaponSwap, items: swapItems };
    }
  }

  let nextPersonalStash = save.personalStash;
  if (save.personalStash) {
    let psChanged = false;
    let psItems = save.personalStash.items;
    for (let i = 0; i < save.personalStash.items.length; i++) {
      const it = save.personalStash.items[i];
      if (!it || isEmptyPkItem(it)) continue;
      const updated = transform(it);
      if (updated) {
        if (!psChanged) {
          psItems = save.personalStash.items.map(clonePkItem);
          psChanged = true;
        }
        psItems[i] = updated;
      }
    }
    if (psChanged) {
      nextPersonalStash = { ...save.personalStash, items: psItems };
    }
  }

  let nextSharedStash = save.sharedStash;
  if (save.sharedStash) {
    let sharedChanged = false;
    let nextPages = save.sharedStash.pages;
    for (let p = 0; p < save.sharedStash.pages.length; p++) {
      const page = save.sharedStash.pages[p];
      if (!page || page.items.length === 0) continue;
      let pageChanged = false;
      let pageItems = page.items;
      for (let i = 0; i < page.items.length; i++) {
        const it = page.items[i];
        if (!it || isEmptyPkItem(it)) continue;
        const updated = transform(it);
        if (updated) {
          if (!pageChanged) {
            pageItems = page.items.map(clonePkItem);
            pageChanged = true;
          }
          pageItems[i] = updated;
        }
      }
      if (pageChanged) {
        if (!sharedChanged) {
          nextPages = [...save.sharedStash.pages];
          sharedChanged = true;
        }
        nextPages[p] = { ...page, items: pageItems };
      }
    }
    if (sharedChanged) {
      nextSharedStash = { ...save.sharedStash, pages: nextPages };
    }
  }

  if (
    !heroChanged &&
    nextWeaponSwap === save.weaponSwap &&
    nextPersonalStash === save.personalStash &&
    nextSharedStash === save.sharedStash
  ) {
    return save;
  }

  return {
    ...save,
    hero: nextHero,
    weaponSwap: nextWeaponSwap,
    personalStash: nextPersonalStash,
    sharedStash: nextSharedStash,
  };
}

/** Immutably identify every unidentified non-gold/non-gem item across the entire save archive. */
export function identifyAllItemsInSave(save: LoadedSave): IdentifyAllResult {
  let identifiedCount = 0;
  const nextSave = mapAllSaveItems(save, (item) => {
    if (!isIdentifiableItem(item)) return null;
    identifiedCount++;
    const copy = clonePkItem(item);
    copy.bId = encodeBId(getItemMagical(copy), true);
    return copy;
  });
  return { save: nextSave, identifiedCount };
}

/** Immutably repair all damaged items and refill all depleted item/staff charges across the entire save. */
export function repairAndRechargeAllInSave(save: LoadedSave): RepairAllResult {
  let repairedCount = 0;
  let rechargedCount = 0;
  const nextSave = mapAllSaveItems(save, (item) => {
    const needRepair = isRepairableItem(item);
    const needRecharge = isRechargeableItem(item);
    if (!needRepair && !needRecharge) return null;
    const copy = clonePkItem(item);
    if (needRepair) {
      copy.iDurability = copy.iMaxDur;
      repairedCount++;
    }
    if (needRecharge) {
      copy.iCharges = copy.iMaxCharges;
      rechargedCount++;
    }
    return copy;
  });
  return { save: nextSave, repairedCount, rechargedCount };
}

export type SaveSearchFilter =
  | 'all'
  | 'equipped'
  | 'bags'
  | 'personalStash'
  | 'sharedStash'
  | 'uniquesAndSets'
  | 'socketed'
  | 'unidentified';

export interface SaveSearchResult {
  readonly ref: SelectedItemRef;
  readonly item: PkItem;
  readonly info: ItemDisplayInfo;
  readonly locationLabel: string;
  readonly tab: EditorTabId;
}

const SWAP_SHORT_NAMES = ['Swap 1 L', 'Swap 1 R', 'Swap 2 L', 'Swap 2 R'] as const;

function formatSearchLocation(ref: SelectedItemRef): { label: string; tab: EditorTabId } {
  switch (ref.container) {
    case 'invBody': {
      const slotMeta = INVBODY_SLOTS[ref.index];
      return {
        label: slotMeta ? `Equipped · ${slotMeta.name}` : `Equipped · Slot #${ref.index}`,
        tab: 'inventory',
      };
    }
    case 'weaponSwap':
      return {
        label: `Weapon Swap · ${SWAP_SHORT_NAMES[ref.index] ?? `#${ref.index + 1}`}`,
        tab: 'inventory',
      };
    case 'invList':
      return { label: `Backpack · #${ref.index + 1}`, tab: 'inventory' };
    case 'spdList':
      return { label: `Belt · Slot ${ref.index + 1}`, tab: 'inventory' };
    case 'sigilList':
      return { label: `Sigil Bag · #${ref.index + 1}`, tab: 'inventory' };
    case 'personalStash':
      return { label: `Personal Stash · #${ref.index + 1}`, tab: 'stash' };
    case 'sharedStash':
      return {
        label: `Shared Stash · Page ${(ref.stashPage ?? 0) + 1}`,
        tab: 'stash',
      };
  }
}

function matchesSearchFilter(
  ref: SelectedItemRef,
  item: PkItem,
  info: ItemDisplayInfo,
  filter: SaveSearchFilter,
): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'equipped':
      return ref.container === 'invBody' || ref.container === 'weaponSwap';
    case 'bags':
      return (
        ref.container === 'invList' ||
        ref.container === 'spdList' ||
        ref.container === 'sigilList'
      );
    case 'personalStash':
      return ref.container === 'personalStash';
    case 'sharedStash':
      return ref.container === 'sharedStash';
    case 'uniquesAndSets':
      return info.isUnique || info.isSet;
    case 'socketed':
      return info.totalSockets > 0;
    case 'unidentified':
      return isIdentifiableItem(item);
  }
}

/**
 * Search every item across Equipment, Weapon Swap, Backpack, Belt, Sigil Bag,
 * Personal Stash, and all 100 Shared Stash pages by name, base type, set name,
 * category, rarity, affix text, socketed gem names, or item/unique ID.
 */
export function searchItemsInSave(
  save: LoadedSave,
  catalogs: GameCatalogs | null,
  query: string,
  filter: SaveSearchFilter = 'all',
  limit = 150,
): SaveSearchResult[] {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  const results: SaveSearchResult[] = [];

  forEachSaveItem(save, (item, ref) => {
    const info = describeItem(item, catalogs);
    if (info.isEmpty) return;
    if (!matchesSearchFilter(ref, item, info, filter)) return;

    const { label, tab } = formatSearchLocation(ref);

    if (tokens.length > 0) {
      const gemNames = info.socketedGems
        .filter((g): g is NonNullable<typeof g> => g !== null)
        .map((g) => g.name)
        .join(' ');
      const haystack = [
        info.name,
        info.baseName,
        info.subtitle,
        info.setName ?? '',
        info.categoryLabel,
        info.rarity,
        label,
        gemNames,
        `#${item.wIndx}`,
        item.iUniqueId >= 0 ? `u#${item.iUniqueId}` : '',
        ...info.affixLines,
      ]
        .join(' ')
        .toLowerCase();

      if (!tokens.every((tok) => haystack.includes(tok))) {
        return;
      }
    }

    results.push({ ref, item, info, locationLabel: label, tab });
  });

  // Sort equipped first, then bags, personal stash, shared stash; within same container by rarity & name
  const containerOrder: Record<SelectedItemRef['container'], number> = {
    invBody: 0,
    weaponSwap: 1,
    invList: 2,
    spdList: 3,
    sigilList: 4,
    personalStash: 5,
    sharedStash: 6,
  };
  results.sort((a, b) => {
    const ca = containerOrder[a.ref.container];
    const cb = containerOrder[b.ref.container];
    if (ca !== cb) return ca - cb;
    if (a.ref.container === 'sharedStash' && b.ref.container === 'sharedStash') {
      const pa = a.ref.stashPage ?? 0;
      const pb = b.ref.stashPage ?? 0;
      if (pa !== pb) return pa - pb;
    }
    const pa = getAutoSortPriority(a.info);
    const pb = getAutoSortPriority(b.info);
    if (pa !== pb) return pa - pb;
    return a.info.name.localeCompare(b.info.name);
  });

  return limit > 0 && results.length > limit ? results.slice(0, limit) : results;
}
