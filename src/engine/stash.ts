/**
 * Auxiliary TH4 save stream binary parsers & serializers:
 *   - Personal Stash (`trans`): BE32 `HEL4` + BE32 `ver=31` + BE32 `count` + LE `int16[50]` (`10x5`) + `N*64B`
 *   - Shared Stash (`spstash`/`mpstash`/etc.): BE32 `HEL4` + BE32 `ver=31` + 100 pages of [BE32 `count`, LE `int16[130]` (`10x13`), `N*64B`]
 *   - Additional Hero Data (`additionalherodata`): `512B` (`0x200`)
 *   - Weapon Swap (`wpnswp`): `256B` (`4 * 64B`)
 *   - Spell Hotkeys (`spellhotkeys`): `192B` (`0xC0`)
 *
 * Verified against `TH4.exe` v0.872 disassembly (#168, #170 & #251).
 * NOTE: Header ints & page counts in `trans` and `*stash` are BIG-ENDIAN (`SaveUInt`/`LoadUInt`),
 * while grid `int16_t` cells and `PkItemStruct` entries are LITTLE-ENDIAN!
 */

import type {
  AdditionalHeroData,
  PersonalStashData,
  PkItem,
  SharedStashData,
  SharedStashPage,
  SpellHotkeysData,
  WeaponSwapData,
} from '../types/save';
import { readFixedLatin1String, writeFixedLatin1String } from './hero';
import {
  createEmptyPkItem,
  CURRENT_SAVE_VER,
  parsePkItem,
  PKITEM_SIZE,
  serializePkItem,
} from './pkitem';

export const STASH_MAGIC = 'HEL4';
export const STASH_MAGIC_U32_BE = 0x48454c34; // 'HEL4' in BE order [0x48, 0x45, 0x4C, 0x34]

export const PERSONAL_STASH_COLS = 10;
export const PERSONAL_STASH_ROWS = 5;
export const PERSONAL_STASH_CELLS = PERSONAL_STASH_COLS * PERSONAL_STASH_ROWS; // 50 int16 = 100B
export const PERSONAL_STASH_HEADER_SIZE = 12 + PERSONAL_STASH_CELLS * 2; // 112 bytes

export const SHARED_STASH_PAGE_COUNT = 100;
export const SHARED_STASH_COLS = 10;
export const SHARED_STASH_ROWS = 13;
export const SHARED_STASH_CELLS = SHARED_STASH_COLS * SHARED_STASH_ROWS; // 130 int16 = 260B
export const SHARED_STASH_EMPTY_PAGE_BYTES = 4 + SHARED_STASH_CELLS * 2; // 264 bytes
export const SHARED_STASH_EMPTY_SIZE = 8 + SHARED_STASH_PAGE_COUNT * SHARED_STASH_EMPTY_PAGE_BYTES; // 26,408 bytes

export const ADDITIONAL_HERO_DATA_SIZE = 0x200; // 512 bytes
export const VERSION_STR_BYTES = 10;

export const WEAPON_SWAP_COUNT = 4;
export const WEAPON_SWAP_SIZE = WEAPON_SWAP_COUNT * PKITEM_SIZE; // 256 bytes

export const SPELL_HOTKEYS_COUNT = 64;
export const SPELL_HOTKEYS_SIZE = 0xc0; // 192 bytes

/** Create an empty Personal Stash (`trans`, 10x5 `int16[50]`). */
export function createEmptyPersonalStash(version = CURRENT_SAVE_VER): PersonalStashData {
  return {
    magic: STASH_MAGIC,
    version,
    grid: new Array<number>(PERSONAL_STASH_CELLS).fill(0),
    items: [],
  };
}

/**
 * Parse the `trans` (Personal Stash) stream:
 * `+0x00` BE32 `'HEL4'`, `+0x04` BE32 version (`31`), `+0x08` BE32 `numItems` (`0..50`),
 * `+0x0C` LE `int16[50]` (`10 cols x 5 rows` = 100B), `+0x70` `numItems * 64B` `PkItemStruct`.
 */
export function parsePersonalStash(bytes: Uint8Array): PersonalStashData {
  if (bytes.byteLength < PERSONAL_STASH_HEADER_SIZE) {
    throw new RangeError(
      `parsePersonalStash: buffer too small (${bytes.byteLength} B); expected >= ${PERSONAL_STASH_HEADER_SIZE} B`,
    );
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magicBE = view.getUint32(0x00, false);
  if (magicBE !== STASH_MAGIC_U32_BE) {
    throw new Error(
      `parsePersonalStash: bad magic 0x${magicBE.toString(16)}, expected 0x${STASH_MAGIC_U32_BE.toString(16)} ("${STASH_MAGIC}")`,
    );
  }

  const version = view.getUint32(0x04, false);
  const numItems = view.getInt32(0x08, false);
  if (numItems < 0 || numItems > PERSONAL_STASH_CELLS) {
    throw new RangeError(
      `parsePersonalStash: invalid item count ${numItems} (expected 0..${PERSONAL_STASH_CELLS})`,
    );
  }

  const expectedSize = PERSONAL_STASH_HEADER_SIZE + numItems * PKITEM_SIZE;
  if (bytes.byteLength < expectedSize) {
    throw new RangeError(
      `parsePersonalStash: truncated buffer (${bytes.byteLength} B), expected ${expectedSize} B for ${numItems} items`,
    );
  }

  const grid = new Array<number>(PERSONAL_STASH_CELLS);
  for (let i = 0; i < PERSONAL_STASH_CELLS; i++) {
    grid[i] = view.getInt16(0x0c + i * 2, true);
  }

  const items: PkItem[] = new Array<PkItem>(numItems);
  for (let i = 0; i < numItems; i++) {
    items[i] = parsePkItem(view, PERSONAL_STASH_HEADER_SIZE + i * PKITEM_SIZE);
  }

  return {
    magic: STASH_MAGIC,
    version,
    grid,
    items,
  };
}

/**
 * Serialize a `PersonalStashData` back into exact `trans` stream bytes.
 */
export function serializePersonalStash(stash: PersonalStashData): Uint8Array {
  const numItems = stash.items.length;
  const totalSize = PERSONAL_STASH_HEADER_SIZE + numItems * PKITEM_SIZE;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);

  view.setUint32(0x00, STASH_MAGIC_U32_BE, false);
  view.setUint32(0x04, stash.version >>> 0, false);
  view.setInt32(0x08, numItems | 0, false);

  for (let i = 0; i < PERSONAL_STASH_CELLS; i++) {
    view.setInt16(0x0c + i * 2, stash.grid[i] ?? 0, true);
  }

  for (let i = 0; i < numItems; i++) {
    serializePkItem(stash.items[i]!, out, PERSONAL_STASH_HEADER_SIZE + i * PKITEM_SIZE);
  }

  return out;
}

/** Create an empty 100-page Shared Stash (`spstash` / `mpstash` / etc.). */
export function createEmptySharedStash(version = CURRENT_SAVE_VER): SharedStashData {
  const pages: SharedStashPage[] = new Array<SharedStashPage>(SHARED_STASH_PAGE_COUNT);
  for (let p = 0; p < SHARED_STASH_PAGE_COUNT; p++) {
    pages[p] = {
      grid: new Array<number>(SHARED_STASH_CELLS).fill(0),
      items: [],
    };
  }
  return {
    magic: STASH_MAGIC,
    version,
    pages,
  };
}

/**
 * Parse a Shared Stash stream (`spstash` / `mpstash` / `clstash` / etc.):
 * BE32 `'HEL4'` + BE32 `version` + 100 pages of [BE32 `numItems`, LE `int16[130]` (`10x13`), `numItems * 64B`].
 */
export function parseSharedStash(bytes: Uint8Array): SharedStashData {
  if (bytes.byteLength < SHARED_STASH_EMPTY_SIZE) {
    throw new RangeError(
      `parseSharedStash: buffer too small (${bytes.byteLength} B); expected >= ${SHARED_STASH_EMPTY_SIZE} B`,
    );
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magicBE = view.getUint32(0x00, false);
  if (magicBE !== STASH_MAGIC_U32_BE) {
    throw new Error(
      `parseSharedStash: bad magic 0x${magicBE.toString(16)}, expected 0x${STASH_MAGIC_U32_BE.toString(16)} ("${STASH_MAGIC}")`,
    );
  }

  const version = view.getUint32(0x04, false);
  let pos = 8;
  const pages: SharedStashPage[] = new Array<SharedStashPage>(SHARED_STASH_PAGE_COUNT);

  for (let p = 0; p < SHARED_STASH_PAGE_COUNT; p++) {
    if (pos + SHARED_STASH_EMPTY_PAGE_BYTES > bytes.byteLength) {
      throw new RangeError(`parseSharedStash: truncated at page ${p} header (offset ${pos})`);
    }
    const numItems = view.getInt32(pos, false);
    pos += 4;
    if (numItems < 0 || numItems > SHARED_STASH_CELLS) {
      throw new RangeError(
        `parseSharedStash: invalid item count ${numItems} on page ${p} (expected 0..${SHARED_STASH_CELLS})`,
      );
    }

    const grid = new Array<number>(SHARED_STASH_CELLS);
    for (let i = 0; i < SHARED_STASH_CELLS; i++) {
      grid[i] = view.getInt16(pos + i * 2, true);
    }
    pos += SHARED_STASH_CELLS * 2;

    if (pos + numItems * PKITEM_SIZE > bytes.byteLength) {
      throw new RangeError(
        `parseSharedStash: truncated at page ${p} items (need ${numItems * PKITEM_SIZE} B at offset ${pos})`,
      );
    }

    const items: PkItem[] = new Array<PkItem>(numItems);
    for (let i = 0; i < numItems; i++) {
      items[i] = parsePkItem(view, pos);
      pos += PKITEM_SIZE;
    }

    pages[p] = { grid, items };
  }

  return {
    magic: STASH_MAGIC,
    version,
    pages,
  };
}

/**
 * Serialize a 100-page `SharedStashData` back to exact stream bytes.
 */
export function serializeSharedStash(stash: SharedStashData): Uint8Array {
  if (stash.pages.length !== SHARED_STASH_PAGE_COUNT) {
    throw new RangeError(
      `serializeSharedStash: expected ${SHARED_STASH_PAGE_COUNT} pages, got ${stash.pages.length}`,
    );
  }

  let totalSize = 8;
  for (let p = 0; p < SHARED_STASH_PAGE_COUNT; p++) {
    totalSize += SHARED_STASH_EMPTY_PAGE_BYTES + stash.pages[p]!.items.length * PKITEM_SIZE;
  }

  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint32(0x00, STASH_MAGIC_U32_BE, false);
  view.setUint32(0x04, stash.version >>> 0, false);

  let pos = 8;
  for (let p = 0; p < SHARED_STASH_PAGE_COUNT; p++) {
    const page = stash.pages[p]!;
    const numItems = page.items.length;
    view.setInt32(pos, numItems | 0, false);
    pos += 4;

    for (let i = 0; i < SHARED_STASH_CELLS; i++) {
      view.setInt16(pos + i * 2, page.grid[i] ?? 0, true);
    }
    pos += SHARED_STASH_CELLS * 2;

    for (let i = 0; i < numItems; i++) {
      serializePkItem(page.items[i]!, out, pos);
      pos += PKITEM_SIZE;
    }
  }

  return out;
}

/**
 * Parse `additionalherodata` (`512B` = `0x200`).
 */
export function parseAdditionalHeroData(bytes: Uint8Array): AdditionalHeroData {
  if (bytes.byteLength !== ADDITIONAL_HERO_DATA_SIZE) {
    throw new RangeError(
      `parseAdditionalHeroData: expected ${ADDITIONAL_HERO_DATA_SIZE} B, got ${bytes.byteLength} B`,
    );
  }

  const rawBuffer = bytes.slice();
  const view = new DataView(rawBuffer.buffer, rawBuffer.byteOffset, rawBuffer.byteLength);

  const createdVersion = readFixedLatin1String(rawBuffer, 0x00, VERSION_STR_BYTES);
  const lastSavedVersion = readFixedLatin1String(rawBuffer, 0x0a, VERSION_STR_BYTES);
  const unlockedStashTabs = view.getInt32(0x14, true);
  const currentStashTab = view.getInt32(0x18, true);

  return {
    createdVersion,
    lastSavedVersion,
    unlockedStashTabs,
    currentStashTab,
    rawBuffer,
  };
}

/**
 * Serialize `AdditionalHeroData` back into an exact 512-byte buffer, preserving trailing padding bit-exact.
 */
export function serializeAdditionalHeroData(data: AdditionalHeroData): Uint8Array {
  const out =
    data.rawBuffer && data.rawBuffer.byteLength === ADDITIONAL_HERO_DATA_SIZE
      ? data.rawBuffer.slice()
      : new Uint8Array(ADDITIONAL_HERO_DATA_SIZE);

  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);

  if (readFixedLatin1String(out, 0x00, VERSION_STR_BYTES) !== data.createdVersion) {
    writeFixedLatin1String(out, 0x00, VERSION_STR_BYTES, data.createdVersion);
  }
  if (readFixedLatin1String(out, 0x0a, VERSION_STR_BYTES) !== data.lastSavedVersion) {
    writeFixedLatin1String(out, 0x0a, VERSION_STR_BYTES, data.lastSavedVersion);
  }

  view.setInt32(0x14, data.unlockedStashTabs | 0, true);
  view.setInt32(0x18, data.currentStashTab | 0, true);

  return out;
}

/**
 * Parse `wpnswp` (`256B` = `4 * 64B` `PkItemStruct`).
 */
export function parseWeaponSwap(bytes: Uint8Array): WeaponSwapData {
  if (bytes.byteLength !== WEAPON_SWAP_SIZE) {
    throw new RangeError(
      `parseWeaponSwap: expected ${WEAPON_SWAP_SIZE} B, got ${bytes.byteLength} B`,
    );
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    items: [
      parsePkItem(view, 0 * PKITEM_SIZE),
      parsePkItem(view, 1 * PKITEM_SIZE),
      parsePkItem(view, 2 * PKITEM_SIZE),
      parsePkItem(view, 3 * PKITEM_SIZE),
    ],
  };
}

/**
 * Serialize `WeaponSwapData` back to an exact 256-byte buffer.
 */
export function serializeWeaponSwap(data: WeaponSwapData): Uint8Array {
  const out = new Uint8Array(WEAPON_SWAP_SIZE);
  const empty = createEmptyPkItem();
  for (let i = 0; i < WEAPON_SWAP_COUNT; i++) {
    serializePkItem(data.items[i] ?? empty, out, i * PKITEM_SIZE);
  }
  return out;
}

/**
 * Parse `spellhotkeys` (`192B` = `0xC0`: LE `u16[64]` spell IDs + `u8[64]` spell types).
 */
export function parseSpellHotkeys(bytes: Uint8Array): SpellHotkeysData {
  if (bytes.byteLength !== SPELL_HOTKEYS_SIZE) {
    throw new RangeError(
      `parseSpellHotkeys: expected ${SPELL_HOTKEYS_SIZE} B, got ${bytes.byteLength} B`,
    );
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const spellIds = new Array<number>(SPELL_HOTKEYS_COUNT);
  const spellTypes = new Array<number>(SPELL_HOTKEYS_COUNT);

  for (let i = 0; i < SPELL_HOTKEYS_COUNT; i++) {
    spellIds[i] = view.getUint16(i * 2, true);
    spellTypes[i] = bytes[0x80 + i]!;
  }

  return { spellIds, spellTypes };
}

/**
 * Serialize `SpellHotkeysData` back to an exact 192-byte buffer.
 */
export function serializeSpellHotkeys(data: SpellHotkeysData): Uint8Array {
  const out = new Uint8Array(SPELL_HOTKEYS_SIZE);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  for (let i = 0; i < SPELL_HOTKEYS_COUNT; i++) {
    view.setUint16(i * 2, (data.spellIds[i] ?? 0) & 0xffff, true);
    out[0x80 + i] = (data.spellTypes[i] ?? 0) & 0xff;
  }
  return out;
}
