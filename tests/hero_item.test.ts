import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  buildCatalogIndex,
  getGemBonusText,
  getItemGridSize,
  getSubclassForHero,
  loadCatalogs,
  makeSubclassKey,
} from '@/engine/catalog';
import { codecDecode } from '@/engine/codec';
import {
  addItemToListAndGrid,
  autoSortGrid,
  canPlaceInGrid,
  findFirstFreeSlot,
  getItemFootprintInGrid,
  GRID_SPECS,
  placeItemInGrid,
  rebuildGridValidation,
  removeItemFromGrid,
  removeItemFromListAndGrid,
  syncGoldPiles,
} from '@/engine/grid';
import {
  cloneHero,
  displayToFixedPoint,
  getCompositeSubclassId,
  getSubclassTriple,
  HERO_SIZE_V31,
  parseHero,
  serializeHero,
} from '@/engine/hero';
import { parseMpq } from '@/engine/mpq';
import {
  CREATE_INFO_FLAGS,
  createBaseOrGemOrSigilPkItem,
  createEmptyPkItem,
  createGemPkItem,
  createGoldPkItem,
  createUniqueOrSetPkItem,
  CURRENT_ITEM_VER,
  CURRENT_SAVE_VER,
  EMPTY_ITEM_INDEX,
  encodeBId,
  getItemIdentified,
  getItemMagical,
  isEmptyPkItem,
  isGoldPkItem,
  ITEM_MAGICAL,
  MAX_GOLD_STACK_NORMAL,
  parsePkItem,
  parsePkItemFromBytes,
  PKITEM_SIZE,
  pkItemToBytes,
  serializePkItem,
  setItemSockets,
} from '@/engine/pkitem';
import {
  clampToSafe,
  computeMaxBaseStatSum,
  computeMaxStats,
  getExpBoundsForLevel,
  getMaxLevel,
  getMaxSpellLevel,
  MAX_HP_MANA_FIXED,
  validateHero,
} from '@/engine/sanitizer';
import {
  ADDITIONAL_HERO_DATA_SIZE,
  createEmptyPersonalStash,
  createEmptySharedStash,
  parseAdditionalHeroData,
  parsePersonalStash,
  parseSharedStash,
  parseSpellHotkeys,
  parseWeaponSwap,
  PERSONAL_STASH_HEADER_SIZE,
  serializeAdditionalHeroData,
  serializePersonalStash,
  serializeSharedStash,
  serializeSpellHotkeys,
  serializeWeaponSwap,
  SHARED_STASH_EMPTY_SIZE,
  SHARED_STASH_PAGE_COUNT,
  SPELL_HOTKEYS_SIZE,
  WEAPON_SWAP_SIZE,
} from '@/engine/stash';
import type { GameCatalogs } from '@/types/catalog';
import type { PkItem } from '@/types/save';

const ROOT = resolve(__dirname, '..');
const FIXTURE_SSV = resolve(ROOT, 'tests/fixtures/th4sp_0.ssv');
const DATA_DIR = resolve(ROOT, 'public/data');

function loadFixtureStreams(): Record<string, Uint8Array> {
  const raw = new Uint8Array(readFileSync(FIXTURE_SSV));
  const archive = parseMpq(raw);
  const decoded: Record<string, Uint8Array> = {};
  for (const [name, enc] of archive.files.entries()) {
    const res = codecDecode(enc);
    if (!res.valid) {
      throw new Error(`Fixture stream "${name}" failed SHA-0 decode`);
    }
    decoded[name] = res.data;
  }
  return decoded;
}

function loadDiskCatalogsSync(): GameCatalogs {
  const readJson = (file: string) =>
    JSON.parse(readFileSync(resolve(DATA_DIR, file), 'utf-8'));
  return buildCatalogIndex({
    items: readJson('items.json'),
    uniques: readJson('uniques.json'),
    gems: readJson('gems.json'),
    classes: readJson('classes.json'),
  });
}

describe('PkItem 64-byte codec, item spawners & 6-socket gem insertion', () => {
  const catalogs = loadDiskCatalogsSync();

  it('round-trips arbitrary 64-byte PkItem bit-exact (including negative i64 seed & all fields)', () => {
    const item: PkItem = {
      wItemVer: 7,
      wSaveVer: 31,
      iCreateInfo: CREATE_INFO_FLAGS.UNIQUE_OR_SET | CREATE_INFO_FLAGS.ENHANCED,
      iSeed: -987654321n, // sign-extended negative int32 -> high dword 0xFFFFFFFF
      iCreateLvl: 85,
      iMF: 6500,
      wIndx: 394,
      iUniqueId: 1234,
      bId: encodeBId(ITEM_MAGICAL.UNIQUE_OR_SET, true),
      ivalue: 123456,
      iDurability: 42,
      iMaxDur: 60,
      iCharges: 12,
      iMaxCharges: 20,
      bExtraSockets: 6,
      iSockets: [1238, 1247, 1257, 1267, 1277, 1357],
      iCraftAffixes: [10, 25, -1, 400, -1],
      bEnchantType: 3,
      bEnchantLevel: 7,
      bField3E: 0xa5,
      bCraftTier: 6,
    };

    const bytes = pkItemToBytes(item);
    expect(bytes.byteLength).toBe(PKITEM_SIZE);
    // Exact byte offsets per UnPackItem_64B (0x01FE007A): +0x3E = bCraftTier, +0x3F = trailing reserved byte
    expect(bytes[0x3e]).toBe(6);
    expect(bytes[0x3f]).toBe(0xa5);

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const parsed = parsePkItem(view, 0);
    expect(parsed.wItemVer).toBe(7);
    expect(parsed.wSaveVer).toBe(31);
    expect(parsed.iCreateInfo).toBe(0x22);
    expect(parsed.iSeed).toBe(-987654321n);
    expect(parsed.iCreateLvl).toBe(85);
    expect(parsed.iMF).toBe(6500);
    expect(parsed.wIndx).toBe(394);
    expect(parsed.iUniqueId).toBe(1234);
    expect(parsed.bId).toBe(0x07);
    expect(parsed.ivalue).toBe(123456);
    expect(parsed.iDurability).toBe(42);
    expect(parsed.iMaxDur).toBe(60);
    expect(parsed.iCharges).toBe(12);
    expect(parsed.iMaxCharges).toBe(20);
    expect(parsed.bExtraSockets).toBe(6);
    expect(parsed.iSockets).toEqual([1238, 1247, 1257, 1267, 1277, 1357]);
    expect(parsed.iCraftAffixes).toEqual([10, 25, -1, 400, -1]);
    expect(parsed.bEnchantType).toBe(3);
    expect(parsed.bEnchantLevel).toBe(7);
    expect(parsed.bField3E).toBe(0xa5);
    expect(parsed.bCraftTier).toBe(6);
    expect(parsed.rawBytes).toEqual(bytes);

    const reserialized = new Uint8Array(PKITEM_SIZE);
    serializePkItem(parsed, reserialized, 0);
    expect(reserialized).toEqual(bytes);
  });

  it('handles empty slot marker (wIndx=0xFFFF) and gold pile creation', () => {
    const empty = createEmptyPkItem();
    expect(empty.wIndx).toBe(EMPTY_ITEM_INDEX);
    expect(isEmptyPkItem(empty)).toBe(true);
    expect(isGoldPkItem(empty)).toBe(false);

    const gold = createGoldPkItem(50_000_000, 12345n);
    expect(isEmptyPkItem(gold)).toBe(false);
    expect(isGoldPkItem(gold)).toBe(true);
    expect(gold.wIndx).toBe(0);
    expect(gold.iCreateInfo).toBe(0);
    expect(gold.bId).toBe(0);
    expect(gold.ivalue).toBe(50_000_000);
    expect(gold.wItemVer).toBe(CURRENT_ITEM_VER);
    expect(gold.wSaveVer).toBe(CURRENT_SAVE_VER);
  });

  it('spawns Unique & Set items with exact flags, non-zero durability, and 6-socket Gems', () => {
    // Pick a durable weapon/armor true Unique (setId === -1) and a Set item (setId >= 0)
    const durableUnique = catalogs.uniques.find((u) => {
      const base = catalogs.itemById.get(u.baseIdx);
      return u.setId === -1 && base !== undefined && base.maxDur > 0 && base.iClass === 1;
    })!;
    expect(durableUnique).toBeDefined();
    const baseItem = catalogs.itemById.get(durableUnique.baseIdx)!;

    const sixGems = [1238, 1247, 1257, 1267, 1277, 1357];
    const spawned = createUniqueOrSetPkItem(durableUnique, baseItem, {
      iCreateLvl: 90,
      iSeed: 0x12345678n,
      totalSockets: 6,
      gemIds: sixGems,
    });

    expect(spawned.wItemVer).toBe(7);
    expect(spawned.wSaveVer).toBe(0x1f);
    expect(spawned.iCreateInfo).toBe(0x220); // UNIQUE_OR_SET (0x20) | NO_UNIQUE (0x200) per 0x01E36454
    expect(spawned.wIndx).toBe(durableUnique.baseIdx);
    expect(spawned.iUniqueId).toBe(durableUnique.uIdx);
    expect(spawned.iDurability).toBe(baseItem.maxDur);
    expect(spawned.iMaxDur).toBe(baseItem.maxDur);
    expect(spawned.iDurability).toBeGreaterThan(0);
    // Match RecreateUnique (0x01E363E3): True Unique (setId < 0) -> _iMagical = 2 -> bId = 0x05
    expect(spawned.bId).toBe((2 << 1) | 1);
    expect(getItemMagical(spawned)).toBe(2);
    expect(getItemIdentified(spawned)).toBe(true);
    expect(spawned.iCreateLvl).toBe(Math.max(90, durableUnique.minLvl));
    expect(spawned.iSeed).toBe(0x12345678n);

    // Passing iCreateLvl=1 for a high-minLvl Unique floors at unique.minLvl unless forceCreateLvl is set
    const highLvUnique = catalogs.uniques.find((u) => u.setId === -1 && u.minLvl >= 50)!;
    const floored = createUniqueOrSetPkItem(highLvUnique, catalogs.itemById.get(highLvUnique.baseIdx), {
      iCreateLvl: 1,
    });
    expect(floored.iCreateLvl).toBe(highLvUnique.minLvl);
    const forcedLow = createUniqueOrSetPkItem(
      highLvUnique,
      catalogs.itemById.get(highLvUnique.baseIdx),
      { iCreateLvl: 1, forceCreateLvl: true },
    );
    expect(forcedLow.iCreateLvl).toBe(1);
    expect(spawned.bExtraSockets).toBe(6);
    expect(spawned.iSockets).toEqual(sixGems);

    // 64B binary round-trip preserves all 6 socketed gems
    const reparsed = parsePkItemFromBytes(pkItemToBytes(spawned));
    expect(reparsed.iSockets).toEqual(sixGems);
    expect(reparsed.bExtraSockets).toBe(6);
    expect(reparsed.iUniqueId).toBe(durableUnique.uIdx);

    // Set item check (setId >= 0 -> _iMagical = 3 -> bId = 0x07)
    const setUnique = catalogs.uniques.find((u) => u.setId >= 0)!;
    const setBase = catalogs.itemById.get(setUnique.baseIdx)!;
    const setItem = createUniqueOrSetPkItem(setUnique, setBase);
    expect(setItem.wItemVer).toBe(7);
    expect(setItem.iCreateInfo).toBe(0x220);
    expect(setItem.iUniqueId).toBe(setUnique.uIdx);
    expect(setItem.wIndx).toBe(setUnique.baseIdx);
    expect(setItem.bId).toBe((3 << 1) | 1);
    expect(getItemMagical(setItem)).toBe(3);
  });

  it('spawns Gems (iCreateInfo=0x10000) and Rare Sigils (iCreateInfo=0x84, iMF=6500, bId=0x05)', () => {
    const gemMeta = catalogs.gemByItemId.get(1238)!;
    const gemBase = catalogs.itemById.get(1238)!;
    const gemItem = createBaseOrGemOrSigilPkItem(gemBase);
    expect(gemItem.wIndx).toBe(1238);
    expect(gemItem.iCreateInfo).toBe(0x10000);
    expect(gemItem.bId).toBe(0x01);

    const gemDirect = createGemPkItem(gemMeta);
    expect(gemDirect.wIndx).toBe(gemMeta.itemId);
    expect(gemDirect.iCreateInfo).toBe(0x10000);

    const sigilBase = catalogs.itemById.get(2504)!;
    const rareSigil = createBaseOrGemOrSigilPkItem(sigilBase, { iCreateLvl: 60 });
    expect(rareSigil.wIndx).toBe(2504);
    expect(rareSigil.iCreateInfo).toBe(0x84); // FORCE_RARE (0x04) | BOSS_TIER (0x80)
    expect(rareSigil.iMF).toBe(6500);
    expect(rareSigil.bId).toBe((2 << 1) | 1); // Rare + identified
    expect(rareSigil.iCreateLvl).toBe(60);
  });

  it('enforces #170 socket reload trim advisory on Magic/Rare/Unique/Set vs Normal/Crafted items', () => {
    const weaponBase = catalogs.items.find((i) => i.iClass === 1 && i.maxDur > 0)!;

    // Normal item: empty extra sockets persist on reload
    const normalWeapon = createBaseOrGemOrSigilPkItem(weaponBase, { quality: 'normal' });
    const normRes = setItemSockets(normalWeapon, 6, [1238, 1239]);
    expect(normRes.totalSockets).toBe(6);
    expect(normRes.highestFilled).toBe(2);
    expect(normRes.bExtraSockets).toBe(6);
    expect(normRes.emptySocketsMayTrimOnReload).toBe(false);
    expect(normRes.warning).toBeUndefined();

    // Rare item with empty extra sockets above highest filled: warns about 0x01E3D139 trim!
    const rareWeapon = createBaseOrGemOrSigilPkItem(weaponBase, { quality: 'rare' });
    const rarePartial = setItemSockets(rareWeapon, 6, [1238, 1239]);
    expect(rarePartial.emptySocketsMayTrimOnReload).toBe(true);
    expect(rarePartial.warning).toBeDefined();

    // Rare item with all 6 sockets filled with gems: persists 100%, no trim warning
    const rareFull = setItemSockets(rareWeapon, 6, [1238, 1239, 1240, 1241, 1242, 1243]);
    expect(rareFull.emptySocketsMayTrimOnReload).toBe(false);
    expect(rareFull.highestFilled).toBe(6);

    // Invalid non-gem itemId rejected
    expect(() => setItemSockets(normalWeapon, 2, [394])).toThrow(RangeError);
  });
});

describe('Real TH4 v31 save fixture (th4sp_0.ssv) bit-exact round-trip', () => {
  const streams = loadFixtureStreams();

  it('round-trips sphero (11,817B) 100% bit-exact and preserves mutations cleanly', () => {
    const origHeroBytes = streams['sphero']!;
    expect(origHeroBytes.byteLength).toBe(HERO_SIZE_V31);

    const hero = parseHero(origHeroBytes);
    expect(hero.magic).toBe('4LEH');
    expect(hero.version).toBe(31);
    expect(hero.name).toBe('asd');
    expect(hero.pClass).toBe(0);
    expect(hero.pSubClass1).toBe(0);
    expect(hero.pSubClass2).toBe(0);
    expect(hero.level).toBe(1);
    expect(hero.experience).toBe(1572n);
    expect(hero.baseStr).toBe(25);
    expect(hero.baseMag).toBe(5);
    expect(hero.baseDex).toBe(15);
    expect(hero.baseVit).toBe(20);
    expect(hero.gold).toBe(225);
    expect(hero.gameMode).toBe(4);
    expect(hero.monstersKilled).toBe(17);
    expect(hero.numInv).toBe(13);
    expect(hero.invBody[4]!.wIndx).toBe(394);
    expect(hero.invBody[5]!.wIndx).toBe(395);

    // Untouched round-trip must be 100% bit-exact
    const reserialized = serializeHero(hero);
    expect(reserialized).toEqual(origHeroBytes);

    // Mutate hero fields and verify lossless round-trip
    const edited = cloneHero(hero);
    edited.name = 'DreadKnight';
    edited.level = 150;
    edited.experience = 11_001_617_000_000n;
    edited.baseStr = 500;
    edited.statPts = 42;
    edited.highestDiffCompleted = 5;
    edited.gcTraitsMask = 0x8000000n;
    edited.masteries[0] = 10;
    edited.perks[12] = 3;

    const editedBytes = serializeHero(edited);
    expect(editedBytes.byteLength).toBe(HERO_SIZE_V31);
    const reparsed = parseHero(editedBytes);
    expect(reparsed.name).toBe('DreadKnight');
    expect(reparsed.level).toBe(150);
    expect(reparsed.experience).toBe(11_001_617_000_000n);
    expect(reparsed.baseStr).toBe(500);
    expect(reparsed.statPts).toBe(42);
    expect(reparsed.highestDiffCompleted).toBe(5);
    expect(reparsed.gcTraitsMask).toBe(0x8000000n);
    expect(reparsed.masteries[0]).toBe(10);
    expect(reparsed.perks[12]).toBe(3);
    // Untouched inventory & padding survived intact
    expect(reparsed.invGrid).toEqual(hero.invGrid);
    expect(reparsed.worldSeed).toBe(hero.worldSeed);
  });

  it('round-trips trans, spstash, additionalherodata, wpnswp & spellhotkeys 100% bit-exact', () => {
    // Personal stash (trans: 112B empty, LE int16[50] grid)
    const transOrig = streams['trans']!;
    expect(transOrig.byteLength).toBe(PERSONAL_STASH_HEADER_SIZE);
    const trans = parsePersonalStash(transOrig);
    expect(trans.magic).toBe('HEL4');
    expect(trans.version).toBe(31);
    expect(trans.grid).toHaveLength(50);
    expect(trans.items).toHaveLength(0);
    expect(serializePersonalStash(trans)).toEqual(transOrig);

    // Shared stash (spstash: 26,408B empty, 100 pages of LE int16[130])
    const stashOrig = streams['spstash']!;
    expect(stashOrig.byteLength).toBe(SHARED_STASH_EMPTY_SIZE);
    const stash = parseSharedStash(stashOrig);
    expect(stash.magic).toBe('HEL4');
    expect(stash.version).toBe(31);
    expect(stash.pages).toHaveLength(SHARED_STASH_PAGE_COUNT);
    expect(stash.pages[0]!.grid).toHaveLength(130);
    expect(serializeSharedStash(stash)).toEqual(stashOrig);

    // Additional hero data (512B)
    const ahdOrig = streams['additionalherodata']!;
    expect(ahdOrig.byteLength).toBe(ADDITIONAL_HERO_DATA_SIZE);
    const ahd = parseAdditionalHeroData(ahdOrig);
    expect(ahd.createdVersion).toBe('v0.861');
    expect(ahd.lastSavedVersion).toBe('v0.861');
    expect(ahd.unlockedStashTabs).toBe(1);
    expect(ahd.currentStashTab).toBe(0);
    expect(serializeAdditionalHeroData(ahd)).toEqual(ahdOrig);

    // Weapon swap (256B = 4 * 64B)
    const wpnOrig = streams['wpnswp']!;
    expect(wpnOrig.byteLength).toBe(WEAPON_SWAP_SIZE);
    const wpn = parseWeaponSwap(wpnOrig);
    expect(wpn.items).toHaveLength(4);
    expect(serializeWeaponSwap(wpn)).toEqual(wpnOrig);

    // Spell hotkeys (192B)
    const hkOrig = streams['spellhotkeys']!;
    expect(hkOrig.byteLength).toBe(SPELL_HOTKEYS_SIZE);
    const hk = parseSpellHotkeys(hkOrig);
    expect(serializeSpellHotkeys(hk)).toEqual(hkOrig);
  });

  it('round-trips populated PersonalStash (10x5 int16) & SharedStash (100x 10x13 int16) with items', () => {
    const pStash = createEmptyPersonalStash();
    const g1 = createGoldPkItem(1000, 11n);
    const g2 = createGoldPkItem(2000, 22n);
    const r1 = addItemToListAndGrid(
      pStash.items,
      pStash.grid,
      GRID_SPECS.personalStash.cols,
      GRID_SPECS.personalStash.rows,
      g1,
      2,
      3,
      { preferredPos: { col: 1, row: 1 } },
    );
    const r2 = addItemToListAndGrid(
      pStash.items,
      pStash.grid,
      GRID_SPECS.personalStash.cols,
      GRID_SPECS.personalStash.rows,
      g2,
      1,
      1,
      { preferredPos: { col: 9, row: 4 } },
    );
    expect(r1.placed).toBe(true);
    expect(r2.placed).toBe(true);

    const pBytes = serializePersonalStash(pStash);
    expect(pBytes.byteLength).toBe(PERSONAL_STASH_HEADER_SIZE + 2 * PKITEM_SIZE);
    const pView = new DataView(pBytes.buffer, pBytes.byteOffset, pBytes.byteLength);
    // Verify BE32 header & count
    expect(pView.getUint32(0, false)).toBe(0x48454c34);
    expect(pView.getUint32(4, false)).toBe(31);
    expect(pView.getInt32(8, false)).toBe(2);
    // Verify LE int16 bottom-left anchor at (row=3, col=1) -> cell 31 = +1; (row=1, col=1) -> cell 11 = -1
    expect(pView.getInt16(12 + 31 * 2, true)).toBe(1);
    expect(pView.getInt16(12 + 11 * 2, true)).toBe(-1);
    expect(pView.getInt16(12 + 49 * 2, true)).toBe(2);

    const pParsed = parsePersonalStash(pBytes);
    expect(pParsed.items).toHaveLength(2);
    expect(pParsed.grid[31]).toBe(1);
    expect(pParsed.grid[11]).toBe(-1);
    expect(pParsed.grid[49]).toBe(2);
    expect(serializePersonalStash(pParsed)).toEqual(pBytes);

    // Populated Shared Stash (page 0 and page 99)
    const sStash = createEmptySharedStash();
    const page0 = sStash.pages[0]!;
    const page99 = sStash.pages[99]!;
    expect(
      addItemToListAndGrid(page0.items, page0.grid, 10, 13, g1, 2, 4, {
        preferredPos: { col: 0, row: 0 },
      }).placed,
    ).toBe(true);
    expect(
      addItemToListAndGrid(page99.items, page99.grid, 10, 13, g2, 2, 2, {
        preferredPos: { col: 8, row: 11 },
      }).placed,
    ).toBe(true);

    const sBytes = serializeSharedStash(sStash);
    expect(sBytes.byteLength).toBe(SHARED_STASH_EMPTY_SIZE + 2 * PKITEM_SIZE);
    const sParsed = parseSharedStash(sBytes);
    expect(sParsed.pages[0]!.items).toHaveLength(1);
    expect(sParsed.pages[0]!.grid[3 * 10 + 0]).toBe(1); // bottom-left of 2x4 at (0,0)
    expect(sParsed.pages[0]!.grid[0 * 10 + 0]).toBe(-1);
    expect(sParsed.pages[99]!.items).toHaveLength(1);
    expect(sParsed.pages[99]!.grid[12 * 10 + 8]).toBe(1); // bottom-left of 2x2 at (8,11)
    expect(serializeSharedStash(sParsed)).toEqual(sBytes);
  });
});

describe('TH4 bottom-left anchor grid engine & gold pile synchronization', () => {
  const streams = loadFixtureStreams();

  it('stamps bottom-left +id anchor and -id continuations, finds free slots, and compacts on removal', () => {
    const grid = new Array<number>(70).fill(0);
    // Place 2x3 item #1 at (col=2, row=0) -> rows 0..2, cols 2..3; anchor at (row=2, col=2)
    expect(placeItemInGrid(grid, 10, 7, 1, 2, 0, 2, 3)).toBe(true);
    expect(grid[2 * 10 + 2]).toBe(1); // bottom-left anchor
    expect(grid[0 * 10 + 2]).toBe(-1);
    expect(grid[0 * 10 + 3]).toBe(-1);
    expect(grid[1 * 10 + 2]).toBe(-1);
    expect(grid[1 * 10 + 3]).toBe(-1);
    expect(grid[2 * 10 + 3]).toBe(-1);

    const fp = getItemFootprintInGrid(grid, 10, 7, 1);
    expect(fp).toEqual({
      itemId: 1,
      col: 2,
      row: 0,
      w: 2,
      h: 3,
      anchorCol: 2,
      anchorRow: 2,
      hasValidAnchor: true,
      isRectangular: true,
      cellCount: 6,
    });

    // Reject overlap, allow moving same item with ignoreItemId=1
    expect(canPlaceInGrid(grid, 10, 7, 3, 1, 2, 2)).toBe(false);
    expect(canPlaceInGrid(grid, 10, 7, 3, 1, 2, 2, 1)).toBe(true);
    expect(canPlaceInGrid(grid, 10, 7, 9, 0, 2, 1)).toBe(false); // out of bounds

    // First free 2x3 slot is (0, 0) since cols 0..1 are empty
    expect(findFirstFreeSlot(grid, 10, 7, 2, 3)).toEqual({ col: 0, row: 0 });
    expect(placeItemInGrid(grid, 10, 7, 2, 0, 0, 2, 3)).toBe(true);
    expect(findFirstFreeSlot(grid, 10, 7, 2, 3)).toEqual({ col: 4, row: 0 });

    // Remove item #1 directly from grid
    expect(removeItemFromGrid(grid, 1)).toBe(6);
    expect(grid[2 * 10 + 2]).toBe(0);
    expect(grid[2 * 10 + 0]).toBe(2); // item #2 untouched

    // Compact list + grid removal decrements higher IDs while preserving +/- sign
    const list = [createGoldPkItem(10), createGoldPkItem(20), createGoldPkItem(30)];
    const g = new Array<number>(50).fill(0);
    placeItemInGrid(g, 10, 5, 1, 0, 0, 1, 1);
    placeItemInGrid(g, 10, 5, 2, 1, 0, 2, 2);
    placeItemInGrid(g, 10, 5, 3, 4, 0, 2, 3);
    const newCount = removeItemFromListAndGrid(list, g, 1); // remove #2
    expect(newCount).toBe(2);
    expect(list).toHaveLength(2);
    expect(list[1]!.ivalue).toBe(30);
    // Old #3 (2x3 at col=4,row=0) is now #2 with bottom-left anchor +2 at (2,4) and -2 at (0,4)
    expect(g[2 * 10 + 4]).toBe(2);
    expect(g[0 * 10 + 4]).toBe(-2);
    expect(g[1 * 10 + 1]).toBe(0); // old #2 cleared
  });

  it('rebuildGridValidation preserves valid real InvGrid verbatim and repairs broken anchors/holes', () => {
    const hero = parseHero(streams['sphero']!);
    const origGrid = [...hero.invGrid];

    const intact = rebuildGridValidation(hero.invList, hero.invGrid, 10, 7, {
      fixedCapacity: 70,
      activeCount: hero.numInv,
    });
    expect(intact.valid).toBe(true);
    expect(intact.numItems).toBe(13);
    expect(intact.issues).toHaveLength(0);
    expect(hero.invGrid).toEqual(origGrid);

    // Corrupt grid: erase item #6's bottom-left anchor (+6 -> -6), add stale ref 99, punch hole at index 2
    hero.invGrid[2 * 10 + 2] = -6;
    hero.invGrid[5 * 10 + 9] = 99;
    hero.invList[2] = createEmptyPkItem();

    const repaired = rebuildGridValidation(hero.invList, hero.invGrid, 10, 7, {
      fixedCapacity: 70,
      activeCount: hero.numInv,
    });
    expect(repaired.valid).toBe(true);
    expect(repaired.numItems).toBe(12);
    expect(repaired.removedEmptySlots).toBe(1);
    expect(repaired.issues.length).toBeGreaterThan(0);
    // Stale ref cleared and every active item 1..12 has a valid +id bottom-left anchor
    expect(hero.invGrid.some((v) => Math.abs(v) > 12)).toBe(false);
    for (let id = 1; id <= 12; id++) {
      const fp = getItemFootprintInGrid(hero.invGrid, 10, 7, id);
      expect(fp?.hasValidAnchor).toBe(true);
    }
  });

  it('syncGoldPiles splits >100M gold across valid InvList/InvGrid piles and clears piles at 0 gold', () => {
    const hero = parseHero(streams['sphero']!);
    expect(hero.gold).toBe(225);
    expect(hero.numInv).toBe(13);

    // Update to 500,000 -> reuses existing single gold pile
    const res1 = syncGoldPiles(hero, 500_000);
    expect(res1.actualGold).toBe(500_000);
    expect(res1.pileCount).toBe(1);
    expect(res1.pilesAdded).toBe(0);
    expect(hero.gold).toBe(500_000);
    expect(hero.numInv).toBe(13);

    // Update to 250,000,000 -> splits into [100M, 100M, 50M] across 3 anchored piles
    const res2 = syncGoldPiles(hero, 250_000_000);
    expect(res2.actualGold).toBe(250_000_000);
    expect(res2.pileCount).toBe(3);
    expect(res2.pilesAdded).toBe(2);
    expect(res2.truncated).toBe(false);
    expect(hero.gold).toBe(250_000_000);
    expect(hero.numInv).toBe(15);

    const goldPiles = hero.invList
      .slice(0, hero.numInv)
      .filter((it) => isGoldPkItem(it));
    expect(goldPiles.map((g) => g.ivalue)).toEqual([
      MAX_GOLD_STACK_NORMAL,
      MAX_GOLD_STACK_NORMAL,
      50_000_000,
    ]);
    for (let i = 0; i < hero.numInv; i++) {
      if (isGoldPkItem(hero.invList[i]!)) {
        const fp = getItemFootprintInGrid(hero.invGrid, 10, 7, i + 1);
        expect(fp?.hasValidAnchor).toBe(true);
      }
    }

    // Set gold to 0 -> removes all 3 piles and compacts numInv back to 12
    const res3 = syncGoldPiles(hero, 0);
    expect(res3.actualGold).toBe(0);
    expect(res3.pileCount).toBe(0);
    expect(res3.pilesRemoved).toBe(3);
    expect(hero.gold).toBe(0);
    expect(hero.numInv).toBe(12);

    // Full backpack gracefully truncates new piles and keeps hero.gold === actual pile sum
    const fullHero = cloneHero(hero);
    fullHero.invGrid.fill(1);
    fullHero.numInv = 70;
    const resFull = syncGoldPiles(fullHero, 250_000_000);
    expect(resFull.truncated).toBe(true);
    expect(resFull.actualGold).toBe(fullHero.gold);
  });

  it('autoSortGrid packs largest items first with bottom-left anchors and rolls back atomically on overflow', () => {
    const small = createGoldPkItem(100, 1n);
    const wide = createGoldPkItem(200, 2n);
    const tall = createGoldPkItem(300, 3n);
    const huge = createGoldPkItem(400, 4n);
    const sizeMap = new Map<PkItem, { w: number; h: number; priority: number; name: string }>([
      [small, { w: 1, h: 1, priority: 8, name: 'Small' }],
      [wide, { w: 2, h: 1, priority: 5, name: 'Wide' }],
      [tall, { w: 1, h: 3, priority: 2, name: 'Tall' }],
      [huge, { w: 2, h: 4, priority: 1, name: 'Huge' }],
    ]);

    const items = [small, wide, tall, huge];
    const grid = new Array<number>(70).fill(0);
    const res = autoSortGrid(items, grid, 10, 7, (it) => sizeMap.get(it)!);
    expect(res.sorted).toBe(true);
    expect(res.numItems).toBe(4);
    // Order must be: 2x4 (h=4), 1x3 (h=3), 2x1 (w*h=2), 1x1 (w*h=1)
    expect(items).toEqual([huge, tall, wide, small]);
    // 2x4 at (0,0) -> bottom-left anchor +1 at (row=3, col=0)
    expect(getItemFootprintInGrid(grid, 10, 7, 1)).toMatchObject({
      col: 0,
      row: 0,
      w: 2,
      h: 4,
      anchorCol: 0,
      anchorRow: 3,
      hasValidAnchor: true,
    });
    // 1x3 at (2,0) -> bottom-left anchor +2 at (row=2, col=2)
    expect(getItemFootprintInGrid(grid, 10, 7, 2)).toMatchObject({
      col: 2,
      row: 0,
      w: 1,
      h: 3,
      anchorCol: 2,
      anchorRow: 2,
      hasValidAnchor: true,
    });

    // Atomic rollback test: 6 items of 2x4 cannot fit in a 10x5 grid (max 5 across, height 5 < 8)
    const overflowItems = Array.from({ length: 6 }, (_, i) => createGoldPkItem(i + 1, BigInt(i + 10)));
    const overflowGrid = new Array<number>(50).fill(0);
    overflowGrid[0] = 99; // sentinel to prove zero mutation on failure
    const snapshotItems = [...overflowItems];
    const snapshotGrid = [...overflowGrid];

    const failRes = autoSortGrid(overflowItems, overflowGrid, 10, 5, () => ({
      w: 2,
      h: 4,
      priority: 1,
      name: 'Oversize',
    }));
    expect(failRes.sorted).toBe(false);
    expect(failRes.numItems).toBe(6);
    expect(overflowItems).toEqual(snapshotItems);
    expect(overflowGrid).toEqual(snapshotGrid);
  });
});

describe('CheckStatsSanitizer & CheckPlrStats validator + clampToSafe', () => {
  const streams = loadFixtureStreams();
  const catalogs = loadDiskCatalogsSync();

  it('validates clean fixture hero as safe and matches exact stat sum & level cap formulas', () => {
    const hero = parseHero(streams['sphero']!);
    const report = validateHero(hero, catalogs.classData);
    expect(report.safe).toBe(true);
    expect(report.warnings).toHaveLength(0);
    expect(report.maxLevel).toBe(150);
    expect(report.statCaps.maxStr).toBe(600);
    expect(report.statCaps.maxMag).toBe(100);
    expect(report.statCaps.maxDex).toBe(400);
    expect(report.statCaps.maxVit).toBe(400);
    expect(report.statCaps.curSum).toBe(65);
    expect(report.statCaps.maxSum).toBe(100); // 90 + 10*1 + floor(2/3)

    // Verify exact spec checkpoints: Lv 50 = 623, Lv 150 = 1690, Ironman Lv 50 = 698, Classic = 460, Trait 0x4000000 = 2810
    const h = cloneHero(hero);
    h.gameMode = 0;
    h.level = 50;
    expect(computeMaxBaseStatSum(h)).toBe(623);
    h.level = 150;
    expect(computeMaxBaseStatSum(h)).toBe(1690);
    h.gameMode = 2; // Ironman (expanded mode)
    h.level = 50;
    expect(computeMaxBaseStatSum(h)).toBe(140 + 25 + 500 + 33); // 698
    h.gameMode = 9; // Classic
    expect(getMaxLevel(h.gameMode)).toBe(50);
    expect(computeMaxBaseStatSum(h)).toBe(460);
    expect(getMaxSpellLevel(50, 9)).toBe(15);
    expect(getMaxSpellLevel(150, 0)).toBe(100);

    // GC Trait 0x4000000 override -> 2810 sum cap & (1800, 10, 500, 500) per-stat caps
    h.gameMode = 0;
    h.gcTraitsMask = 0x4000000n;
    const traitCaps = computeMaxStats(h, catalogs.classData);
    expect(traitCaps.maxSum).toBe(2810);
    expect([traitCaps.maxStr, traitCaps.maxMag, traitCaps.maxDex, traitCaps.maxVit]).toEqual([
      1800, 10, 500, 500,
    ]);

    // Subclass lookup verification (Executioner = (5,2,0) -> id 25 -> (900, 25, 25, 550))
    expect(getCompositeSubclassId(5, 2, 0)).toBe(25);
    expect(getSubclassTriple(25).name).toBe('Executioner');
    const execHero = cloneHero(hero);
    execHero.pClass = 5;
    execHero.pSubClass1 = 2;
    execHero.pSubClass2 = 0;
    const execCaps = computeMaxStats(execHero, catalogs.classData);
    expect([execCaps.maxStr, execCaps.maxMag, execCaps.maxDex, execCaps.maxVit]).toEqual([
      900, 25, 25, 550,
    ]);

    // XP bounds from real ExpLvlsTbl
    const lv1Bounds = getExpBoundsForLevel(1, 0, catalogs.classData)!;
    expect(lv1Bounds.minXp).toBe(0n);
    expect(lv1Bounds.nextLevelXp).toBe(3500n);
    const lv150Bounds = getExpBoundsForLevel(150, 0, catalogs.classData)!;
    expect(lv150Bounds.minXp).toBe(11_001_617_000_000n);
    expect(lv150Bounds.nextLevelXp).toBe(12_000_011_000_000n);
  });

  it('flags all cap violations and clampToSafe brings an illegal hero back to safe=true', () => {
    const hero = parseHero(streams['sphero']!);
    hero.level = 200; // > 150
    hero.experience = 99_000_000_000_000n; // > max XP
    hero.baseStr = 900; // > Warrior 600
    hero.baseMag = 200; // > Warrior 100
    hero.baseDex = 500; // > Warrior 400
    hero.baseVit = 500; // > Warrior 400 (and sum 2100 > 1690)
    hero.maxHpBase = displayToFixedPoint(25_000); // > 20,000
    hero.hpBase = displayToFixedPoint(25_000);
    hero.maxManaBase = displayToFixedPoint(22_000);
    hero.manaBase = displayToFixedPoint(22_000);
    hero.invList[1]!.ivalue = 250_000_000; // > 200M sanitizer cap
    hero.gold = 999; // desynced from pile
    hero.spellLevels[1] = 120; // > max spell lvl 100

    const before = validateHero(hero, catalogs.classData);
    expect(before.safe).toBe(false);
    const codes = new Set(before.warnings.map((w) => w.code));
    expect(codes.has('LEVEL_OUT_OF_RANGE')).toBe(true);
    expect(codes.has('XP_ABOVE_NEXT_LEVEL')).toBe(true);
    expect(codes.has('STAT_EXCEEDS_SUBCLASS_CAP')).toBe(true);
    expect(codes.has('STAT_SUM_EXCEEDS_CAP')).toBe(true);
    expect(codes.has('VITAL_EXCEEDS_CAP')).toBe(true);
    expect(codes.has('GOLD_PILE_EXCEEDS_CAP')).toBe(true);
    expect(codes.has('GOLD_DESYNC_WITH_PILES')).toBe(true);
    expect(codes.has('SPELL_LEVEL_EXCEEDS_CAP')).toBe(true);

    const clamped = clampToSafe(hero, catalogs.classData);
    expect(clamped.report.safe).toBe(true);
    expect(clamped.changes.length).toBeGreaterThan(0);
    expect(clamped.hero.level).toBe(150);
    expect(clamped.hero.baseStr).toBeLessThanOrEqual(600);
    expect(clamped.hero.baseMag).toBeLessThanOrEqual(100);
    expect(
      clamped.hero.baseStr + clamped.hero.baseMag + clamped.hero.baseDex + clamped.hero.baseVit,
    ).toBeLessThanOrEqual(clamped.report.statCaps.maxSum);
    expect(clamped.hero.maxHpBase).toBeLessThanOrEqual(MAX_HP_MANA_FIXED);
    expect(clamped.hero.maxManaBase).toBeLessThanOrEqual(MAX_HP_MANA_FIXED);
    expect(clamped.hero.spellLevels[1]).toBeLessThanOrEqual(100);
    // Original hero remained unmodified (pure clone)
    expect(hero.level).toBe(200);
  });

  it('enforces Classic mode caps, Synergy/Perk stat sum modifiers, and subclass spell masks', () => {
    const hero = parseHero(streams['sphero']!);

    // Synergy 0x01 (+100 sum, +25 all caps), 0x53 (+200 + perk[0x1AF] Mag & sum), perk[0x1C7] (+4*rank sum)
    const synHero = cloneHero(hero);
    synHero.gameMode = 0;
    synHero.level = 50; // base sum = 623
    synHero.synergySlots = [0x01, 0x53, 0, 0];
    synHero.perks[0x1af] = 5;
    synHero.perks[0x1c7] = 10;
    const synCaps = computeMaxStats(synHero, catalogs.classData);
    expect(synCaps.maxSum).toBe(623 + 100 + (200 + 5) + 40); // 968
    expect(synCaps.maxStr).toBe(600 + 25);
    expect(synCaps.maxMag).toBe(100 + 25 + 205);

    // Classic mode caps + disallowed subclass spell detection
    const classicHero = cloneHero(hero);
    classicHero.gameMode = 9;
    classicHero.level = 55; // > Classic cap 50
    classicHero.experience = 2_000_000_000n; // > Classic Lv 50 cap 1,583,198,146
    classicHero.spellLevels[1] = 20; // > Classic cap 15

    // Find a spell disallowed for Warrior (subclass 0) in real classes.json
    const disallowedSpell = catalogs.classData.spells?.find(
      (sp) => sp.bookId === -1 || ((sp.subclassMask >>> 0) & 1) === 0,
    );
    if (disallowedSpell) {
      classicHero.spellLevels[disallowedSpell.id] = 5;
      if (disallowedSpell.id <= 64) {
        classicHero.memSpells |= 1n << BigInt(disallowedSpell.id - 1);
      }
    }

    const before = validateHero(classicHero, catalogs.classData);
    expect(before.safe).toBe(false);
    expect(before.maxLevel).toBe(50);
    if (disallowedSpell) {
      expect(before.warnings.some((w) => w.code === 'SPELL_DISALLOWED_FOR_SUBCLASS')).toBe(true);
    }

    const clamped = clampToSafe(classicHero, catalogs.classData);
    expect(clamped.report.safe).toBe(true);
    expect(clamped.hero.level).toBe(50);
    expect(clamped.hero.spellLevels[1]).toBe(15);
    if (disallowedSpell) {
      expect(clamped.hero.spellLevels[disallowedSpell.id]).toBe(0);
      if (disallowedSpell.id <= 64) {
        expect((clamped.hero.memSpells & (1n << BigInt(disallowedSpell.id - 1))) === 0n).toBe(true);
      }
    }
  });
});

describe('Async browser catalog loader & O(1) lookup maps', () => {
  it('loads real public/data/*.json via loadCatalogs() with complete O(1) maps', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      const fileName = url.split('/').pop()!;
      const body = readFileSync(resolve(DATA_DIR, fileName), 'utf-8');
      return new Response(body, {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const cats = await loadCatalogs('/data/', mockFetch);
    expect(cats.items).toHaveLength(2895);
    expect(cats.uniques).toHaveLength(4926);
    expect(cats.sets).toHaveLength(26);
    expect(cats.gems).toHaveLength(120);
    expect(cats.classData.classes).toHaveLength(6);
    expect(cats.classData.subclasses).toHaveLength(31);
    expect(cats.classData.expNormal).toHaveLength(152);
    expect(cats.classData.expClassic).toHaveLength(52);

    // O(1) map checks
    expect(cats.itemById.get(0)?.name).toBe('Gold');
    expect(cats.uniqueById.get(0)?.name).toBe("Nosferatu's Brooch");
    expect(cats.setById.get(0)?.name).toBe("Midas' Finery");
    const ruby1 = cats.gemByItemId.get(1238)!;
    expect(ruby1.typeName).toBe('Ruby');
    expect(cats.subclassByKey.get(makeSubclassKey(2, 2, 1))?.name).toBe('Necromancer');
    expect(
      getSubclassForHero({ pClass: 5, pSubClass1: 4, pSubClass2: 0 }, cats)?.name,
    ).toBe('Druid');

    // Gem weapon vs armor bonus selection (`iClass === 1` -> weaponText)
    const weapon = cats.items.find((i) => i.iClass === 1)!;
    const armor = cats.items.find((i) => i.iClass === 2)!;
    expect(getGemBonusText(ruby1, weapon)).toBe(ruby1.weaponText);
    expect(getGemBonusText(ruby1, armor)).toBe(ruby1.armorText);

    // Grid size helper respects unique cursor override and base item size
    const spawned = createUniqueOrSetPkItem(cats.uniqueById.get(0)!, cats.itemById.get(156));
    expect(getItemGridSize(spawned, cats)).toEqual({
      w: cats.uniqueById.get(0)!.w,
      h: cats.uniqueById.get(0)!.h,
    });
  });

  it('gracefully loads optional builds.json and indexes synergyById, gcTraitByBit, and perkById', async () => {
    const sampleBuilds = {
      version: '0.872',
      memSpellBitOffset: -1,
      synergies: [{ id: 1, name: 'All-Rounder', description: '+25 to all max stats', statNote: '+100 sum' }],
      gcTraits: [{ bit: 8, maskHex: '0x100', name: 'Scholar', description: 'Magic focus' }],
      perks: [{ id: 114, name: 'Titan Might', description: '+stat cap', maxRank: 10, category: 'Stats' }],
    };

    const mockFetchWithBuilds: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      const fileName = url.split('/').pop()!;
      if (fileName === 'builds.json') {
        return new Response(JSON.stringify(sampleBuilds), { status: 200 });
      }
      const body = readFileSync(resolve(DATA_DIR, fileName), 'utf-8');
      return new Response(body, { status: 200 });
    };

    const withBuilds = await loadCatalogs('./data', mockFetchWithBuilds);
    expect(withBuilds.builds).not.toBeNull();
    expect(withBuilds.builds!.memSpellBitOffset).toBe(-1);
    expect(withBuilds.synergyById.get(1)?.name).toBe('All-Rounder');
    expect(withBuilds.gcTraitByBit.get(8)?.maskHex).toBe('0x100');
    expect(withBuilds.perkById.get(114)?.maxRank).toBe(10);

    // 404 on builds.json degrades cleanly to builds: null without rejecting loadCatalogs()
    const mockFetchNoBuilds: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      const fileName = url.split('/').pop()!;
      if (fileName === 'builds.json') {
        return new Response('Not Found', { status: 404 });
      }
      const body = readFileSync(resolve(DATA_DIR, fileName), 'utf-8');
      return new Response(body, { status: 200 });
    };

    const withoutBuilds = await loadCatalogs('./data', mockFetchNoBuilds);
    expect(withoutBuilds.builds).toBeNull();
    expect(withoutBuilds.synergyById.size).toBe(0);
    expect(withoutBuilds.gcTraitByBit.size).toBe(0);
    expect(withoutBuilds.perkById.size).toBe(0);
  });
});
