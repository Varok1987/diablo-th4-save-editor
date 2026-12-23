import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  autoSortSaveContainer,
  buildCatalogIndex,
  cloneHero,
  cloneItemAtRef,
  clonePkItem,
  computeEquippedSets,
  countSaveMaintenanceStats,
  createBaseOrGemOrSigilPkItem,
  createEmptyPkItem,
  createGemPkItem,
  createGoldPkItem,
  createUniqueOrSetPkItem,
  deleteItemAtRef,
  describeItem,
  encodeBId,
  equipItemToBodySlot,
  exportSaveArchive,
  getExpBoundsForLevel,
  getItemAtRef,
  getItemFootprintInGrid,
  getItemGridSize,
  getItemMagical,
  getSpellIconId,
  identifyAllItemsInSave,
  isEmptyPkItem,
  loadCatalogs,
  loadSaveArchive,
  loadSpellSpriteManifest,
  moveItemInGridContainer,
  pkItemToBytes,
  placeDraggedItemInContainer,
  repairAndRechargeAllInSave,
  resolveSpellSprite,
  searchItemsInSave,
  setItemSockets,
  spawnItemIntoSave,
  syncGoldPiles,
  transferItemBetweenContainers,
  updateItemAtRef,
  validateHero,
} from '@/engine';
import type { GameCatalogs } from '@/types';

const ROOT = resolve(__dirname, '..');
const FIXTURE_SSV = resolve(ROOT, 'tests/fixtures/th4sp_0.ssv');
const DATA_DIR = resolve(ROOT, 'public/data');
const SPRITES_DIR = resolve(ROOT, 'public/sprites');

function loadDiskCatalogs(): GameCatalogs {
  const readJson = (file: string) =>
    JSON.parse(readFileSync(resolve(DATA_DIR, file), 'utf-8'));
  return buildCatalogIndex({
    items: readJson('items.json'),
    uniques: readJson('uniques.json'),
    gems: readJson('gems.json'),
    classes: readJson('classes.json'),
  });
}

describe('End-to-end TH4 .ssv Save Engine integration', () => {
  const fixtureBytes = new Uint8Array(readFileSync(FIXTURE_SSV));
  const catalogs = loadDiskCatalogs();

  it('uses relative ./data base URL by default in loadCatalogs()', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);
      const fileName = url.split('/').pop()!;
      try {
        const body = readFileSync(resolve(DATA_DIR, fileName), 'utf-8');
        return new Response(body, { status: 200 });
      } catch {
        return new Response('Not Found', { status: 404 });
      }
    };

    const loaded = await loadCatalogs(undefined, mockFetch);
    expect(requestedUrls).toEqual([
      './data/items.json',
      './data/uniques.json',
      './data/gems.json',
      './data/classes.json',
      './data/builds.json',
    ]);
    expect(loaded.items).toHaveLength(2895);
  });

  it('classifies Empty, Gold, Gem, Sigil, Ring, Set, Unique, Crafted, Rare, Magic, and Normal items accurately via describeItem()', () => {
    const emptyInfo = describeItem(createEmptyPkItem(), catalogs);
    expect(emptyInfo.isEmpty).toBe(true);
    expect(emptyInfo.shortCode).toBe('---');

    const goldInfo = describeItem(createGoldPkItem(123456), catalogs);
    expect(goldInfo.isGold).toBe(true);
    expect(goldInfo.name).toBe('123,456 Gold');
    expect(goldInfo.shortCode).toBe('GLD');

    // Ring (iMiscId=25, iLoc=5) must NEVER be misclassified as a Sigil!
    const ringBase = catalogs.itemById.get(156)!;
    const rareRing = createBaseOrGemOrSigilPkItem(ringBase, { quality: 'rare', iCreateLvl: 30 });
    const ringInfo = describeItem(rareRing, catalogs);
    expect(ringInfo.isSigil).toBe(false);
    expect(ringInfo.rarity).toBe('rare');
    expect(ringInfo.categoryLabel).toBe('Ring');
    expect(ringInfo.shortCode).toBe('RNG');

    // Sigil (id=2504, iMiscId=25, iLoc=7)
    const sigilBase = catalogs.itemById.get(2504)!;
    const rareSigil = createBaseOrGemOrSigilPkItem(sigilBase, { iCreateLvl: 50 });
    const sigilInfo = describeItem(rareSigil, catalogs);
    expect(sigilInfo.isSigil).toBe(true);
    expect(sigilInfo.rarity).toBe('sigil');
    expect(sigilInfo.subtitle).toBe('Rare Sigil');
    expect(sigilInfo.shortCode).toBe('SGL');

    // Grade X Gem
    const grade10Gem = catalogs.gems.find((g) => g.grade === 10)!;
    const gemInfo = describeItem(createGemPkItem(grade10Gem), catalogs);
    expect(gemInfo.isGem).toBe(true);
    expect(gemInfo.rarity).toBe('gem');
    expect(gemInfo.gemBonusWeapon).toBe(grade10Gem.weaponText);
    expect(gemInfo.gemBonusArmor).toBe(grade10Gem.armorText);
    expect(gemInfo.shortCode).toBe('GEM');

    // Set item (bId = 0x07) & True Unique (bId = 0x05) — verify both with and without catalogs
    const setUnique = catalogs.uniques.find((u) => u.setId >= 0)!;
    const setItem = createUniqueOrSetPkItem(setUnique, catalogs.itemById.get(setUnique.baseIdx));
    expect(setItem.bId).toBe(0x07);
    const setInfo = describeItem(setItem, catalogs);
    expect(setInfo.isSet).toBe(true);
    expect(setInfo.isUnique).toBe(false);
    expect(setInfo.rarity).toBe('set');
    expect(setInfo.setName).toBe(catalogs.setById.get(setUnique.setId)!.name);
    expect(describeItem(setItem, null).isSet).toBe(true);

    const trueUnique = catalogs.uniques.find((u) => u.setId === -1 && u.uidMatched)!;
    const uniqueItem = createUniqueOrSetPkItem(
      trueUnique,
      catalogs.itemById.get(trueUnique.baseIdx),
    );
    expect(uniqueItem.bId).toBe(0x05);
    expect(uniqueItem.wItemVer).toBe(7);
    const uniqueInfo = describeItem(uniqueItem, catalogs);
    expect(uniqueInfo.isUnique).toBe(true);
    expect(uniqueInfo.isSet).toBe(false);
    expect(uniqueInfo.rarity).toBe('unique');
    expect(describeItem(uniqueItem, null).isUnique).toBe(true);

    // Crafted weapon
    const swordBase = catalogs.items.find((i) => i.iType === 1 && i.maxDur > 0 && i.maxDmg > 0)!;
    const crafted = createBaseOrGemOrSigilPkItem(swordBase, {
      quality: 'crafted',
      craftAffixes: [1, 2, -1, -1, -1],
      craftTier: 4,
    });
    const craftInfo = describeItem(crafted, catalogs);
    expect(craftInfo.isCrafted).toBe(true);
    expect(craftInfo.categoryLabel).toBe('Sword');
    expect(craftInfo.shortCode).toBe('SWD');
    expect(craftInfo.durabilityText).toBe(`${swordBase.maxDur} / ${swordBase.maxDur}`);
    expect(craftInfo.damageText).toBeDefined();

    // Magic & Normal
    const magicInfo = describeItem(
      createBaseOrGemOrSigilPkItem(swordBase, { quality: 'magic' }),
      catalogs,
    );
    expect(magicInfo.rarity).toBe('magic');
    const normalInfo = describeItem(
      createBaseOrGemOrSigilPkItem(swordBase, { quality: 'normal' }),
      catalogs,
    );
    expect(normalInfo.rarity).toBe('normal');
  });

  it('loads real th4sp_0.ssv, edits hero/gold, spawns & sockets items across all containers, strips SP session, and round-trips bit-exact', () => {
    const initialSave = loadSaveArchive(fixtureBytes, 'th4sp_0.ssv');
    expect(initialSave.heroStreamName).toBe('sphero');
    expect(initialSave.stashStreamName).toBe('spstash');
    expect(initialSave.hasSpSessionStreams).toBe(true);
    expect(initialSave.personalStash).not.toBeNull();
    expect(initialSave.sharedStash).not.toBeNull();
    expect(initialSave.additionalHeroData).not.toBeNull();
    expect(initialSave.weaponSwap).not.toBeNull();
    expect(initialSave.spellHotkeys).not.toBeNull();

    // 1. Edit Hero stats, level, XP, and Gold (175M across 2 piles <= 100M)
    const editedHero = cloneHero(initialSave.hero);
    editedHero.level = 50;
    const lv50Bounds = getExpBoundsForLevel(50, editedHero.gameMode, catalogs.classData)!;
    editedHero.experience = lv50Bounds.minXp;
    editedHero.baseStr = 250;
    editedHero.baseMag = 50;
    editedHero.baseDex = 150;
    editedHero.baseVit = 150; // sum = 600 <= 623 (Lv 50 standard cap)
    const goldSync = syncGoldPiles(editedHero, 175_000_000);
    expect(goldSync.actualGold).toBe(175_000_000);
    expect(goldSync.pileCount).toBe(2);

    const sanity = validateHero(editedHero, catalogs.classData);
    expect(sanity.safe).toBe(true);

    let save = { ...initialSave, hero: editedHero };

    // 2. Spawn uidMatched True Unique weapon into Inventory & insert 6 Grade X Gems
    const trueUnique = catalogs.uniques.find((u) => {
      const base = catalogs.itemById.get(u.baseIdx);
      return (
        u.uidMatched &&
        u.setId === -1 &&
        base !== undefined &&
        base.iClass === 1 &&
        base.maxDur > 0 &&
        u.w <= 2 &&
        u.h <= 3
      );
    })!;
    expect(trueUnique).toBeDefined();
    const trueUniqueBase = catalogs.itemById.get(trueUnique.baseIdx)!;
    const spawnedUnique = createUniqueOrSetPkItem(trueUnique, trueUniqueBase, {
      iCreateLvl: 75,
    });
    const invSpawn = spawnItemIntoSave(save, 'invList', spawnedUnique, catalogs);
    expect(invSpawn.placed).toBe(true);
    expect(invSpawn.ref).not.toBeNull();
    save = invSpawn.save;

    // Socket 6 Grade X Gems into the spawned Unique via setItemSockets + updateItemAtRef
    const gradeXGems = catalogs.gems.filter((g) => g.grade === 10).slice(0, 6);
    expect(gradeXGems).toHaveLength(6);
    const uniqueInInv = getItemAtRef(save, invSpawn.ref!)!;
    const socketRes = setItemSockets(
      uniqueInInv,
      6,
      gradeXGems.map((g) => g.itemId),
    );
    expect(socketRes.emptySocketsMayTrimOnReload).toBe(false);
    expect(socketRes.highestFilled).toBe(6);
    save = updateItemAtRef(save, invSpawn.ref!, socketRes.item);

    const uniqueDesc = describeItem(getItemAtRef(save, invSpawn.ref!)!, catalogs);
    expect(uniqueDesc.isUnique).toBe(true);
    expect(uniqueDesc.rarity).toBe('unique');
    expect(uniqueDesc.name).toBe(trueUnique.name);
    expect(uniqueDesc.totalSockets).toBe(6);
    expect(uniqueDesc.filledSockets).toBe(6);
    expect(uniqueDesc.socketedGems.every((g) => g !== null && g.grade === 10)).toBe(true);

    // 3. Spawn a Set piece into Personal Stash (`trans`)
    const setEntry = catalogs.uniques.find((u) => u.setId >= 0 && u.uidMatched)!;
    const setItem = createUniqueOrSetPkItem(setEntry, catalogs.itemById.get(setEntry.baseIdx));
    const pStashSpawn = spawnItemIntoSave(save, 'personalStash', setItem, catalogs);
    expect(pStashSpawn.placed).toBe(true);
    save = pStashSpawn.save;

    // Move the Set item within Personal Stash to (col=7, row=0)
    const setSize = getItemGridSize(setItem, catalogs);
    const moveRes = moveItemInGridContainer(
      save,
      'personalStash',
      pStashSpawn.ref!.index,
      10 - setSize.w,
      0,
      catalogs,
    );
    expect(moveRes.moved).toBe(true);
    save = moveRes.save;

    // 4. Spawn a Rare Sigil into Sigil Bag (`sigilList`)
    const sigilBase = catalogs.itemById.get(2504)!;
    const rareSigil = createBaseOrGemOrSigilPkItem(sigilBase, { iCreateLvl: 65 });
    const sigilSpawn = spawnItemIntoSave(save, 'sigilList', rareSigil, catalogs);
    expect(sigilSpawn.placed).toBe(true);
    save = sigilSpawn.save;

    // 5. Spawn a Grade X Gem into Shared Stash Tab 3 (`stashPage = 2`)
    const sharedGem = createGemPkItem(gradeXGems[0]!);
    const sStashSpawn = spawnItemIntoSave(save, 'sharedStash', sharedGem, catalogs, 2);
    expect(sStashSpawn.placed).toBe(true);
    save = sStashSpawn.save;

    // 6. Test cloneItemAtRef (fresh seed) + deleteItemAtRef + equipItemToBodySlot
    const clonedRes = cloneItemAtRef(save, sStashSpawn.ref!, catalogs);
    expect(clonedRes.placed).toBe(true);
    const clonedGem = getItemAtRef(clonedRes.save, clonedRes.ref!)!;
    expect(clonedGem.wIndx).toBe(sharedGem.wIndx);
    expect(clonedGem.iSeed).not.toBe(sharedGem.iSeed);
    // Delete the cloned copy and verify count returns to 1
    save = deleteItemAtRef(clonedRes.save, clonedRes.ref!);
    expect(save.sharedStash!.pages[2]!.items).toHaveLength(1);

    // Equip the 6-socketed Unique into Left Hand (slot 4) as well
    const uniqueBytesBefore = pkItemToBytes(getItemAtRef(save, invSpawn.ref!)!);
    save = equipItemToBodySlot(save, 4, getItemAtRef(save, invSpawn.ref!)!);

    // Original initialSave must remain untouched (immutability)
    expect(initialSave.hero.level).toBe(1);
    expect(initialSave.hero.gold).toBe(225);
    expect(initialSave.personalStash!.items).toHaveLength(0);

    // 7. Export with stripSpSession: true
    const exported = exportSaveArchive(save, { stripSpSession: true, catalogs });
    expect(exported.strippedStreams).toContain('game');
    expect(exported.strippedStreams.some((s) => s.startsWith('perml') || s.startsWith('templ'))).toBe(
      true,
    );
    expect(exported.includedStreams).toContain('sphero');
    expect(exported.includedStreams).toContain('spstash');
    expect(exported.includedStreams).toContain('trans');
    expect(exported.includedStreams).toContain('additionalherodata');
    expect(exported.includedStreams).toContain('wpnswp');
    expect(exported.includedStreams).toContain('spellhotkeys');
    expect(exported.includedStreams).not.toContain('game');

    // 8. Reload exported `.ssv` through full MPQ + PKWARE + SHA-0 codec pipeline
    const reloaded = loadSaveArchive(exported.bytes, exported.fileName);
    expect(reloaded.hasSpSessionStreams).toBe(false);
    expect(reloaded.hero.level).toBe(50);
    expect(reloaded.hero.experience).toBe(lv50Bounds.minXp);
    expect(reloaded.hero.baseStr).toBe(250);
    expect(reloaded.hero.gold).toBe(175_000_000);
    expect(validateHero(reloaded.hero, catalogs.classData).safe).toBe(true);

    // Verify 6-socketed Unique in Inventory & Equipped Left Hand survived bit-exact
    const reloadedUnique = getItemAtRef(reloaded, invSpawn.ref!)!;
    expect(pkItemToBytes(reloadedUnique)).toEqual(uniqueBytesBefore);
    expect(reloadedUnique.iSockets).toEqual(gradeXGems.map((g) => g.itemId));
    expect(pkItemToBytes(reloaded.hero.invBody[4]!)).toEqual(uniqueBytesBefore);

    // Verify bottom-left grid anchors in Inventory, Sigils, Personal Stash, and Shared Stash Tab 3
    for (let i = 0; i < reloaded.hero.numInv; i++) {
      const fp = getItemFootprintInGrid(reloaded.hero.invGrid, 10, 7, i + 1);
      expect(fp?.hasValidAnchor).toBe(true);
    }
    expect(reloaded.hero.numSigils).toBe(1);
    expect(getItemFootprintInGrid(reloaded.hero.sigilGrid, 10, 7, 1)?.hasValidAnchor).toBe(true);
    expect(pkItemToBytes(reloaded.hero.sigilList[0]!)).toEqual(pkItemToBytes(rareSigil));

    expect(reloaded.personalStash!.items).toHaveLength(1);
    const pFp = getItemFootprintInGrid(reloaded.personalStash!.grid, 10, 5, 1)!;
    expect(pFp.hasValidAnchor).toBe(true);
    expect(pFp.col).toBe(10 - setSize.w);
    expect(pFp.row).toBe(0);
    expect(pkItemToBytes(reloaded.personalStash!.items[0]!)).toEqual(pkItemToBytes(setItem));

    expect(reloaded.sharedStash!.pages[2]!.items).toHaveLength(1);
    expect(
      getItemFootprintInGrid(reloaded.sharedStash!.pages[2]!.grid, 10, 13, 1)?.hasValidAnchor,
    ).toBe(true);
    expect(pkItemToBytes(reloaded.sharedStash!.pages[2]!.items[0]!)).toEqual(
      pkItemToBytes(sharedGem),
    );

    // Verify untouched auxiliary streams survived bit-exact
    expect(reloaded.rawStreams['additionalherodata']).toEqual(
      initialSave.rawStreams['additionalherodata'],
    );
    expect(reloaded.rawStreams['wpnswp']).toEqual(initialSave.rawStreams['wpnswp']);
    expect(reloaded.rawStreams['spellhotkeys']).toEqual(initialSave.rawStreams['spellhotkeys']);
  });

  it('preserves SP session streams verbatim when exportSaveArchive({ stripSpSession: false })', () => {
    const initialSave = loadSaveArchive(fixtureBytes, 'th4sp_0.ssv');
    expect(initialSave.hasSpSessionStreams).toBe(true);

    const exported = exportSaveArchive(initialSave, { stripSpSession: false, catalogs });
    expect(exported.strippedStreams).toHaveLength(0);
    expect(exported.includedStreams).toContain('game');

    const reloaded = loadSaveArchive(exported.bytes, exported.fileName);
    expect(reloaded.hasSpSessionStreams).toBe(true);
    for (const [name, origBytes] of Object.entries(initialSave.preserveRawStreams)) {
      expect(reloaded.rawStreams[name]).toEqual(origBytes);
    }
  });

  it('populates affixLines & setBonuses in describeItem() from enriched catalog metadata', () => {
    const baseUnique = catalogs.uniques.find((u) => u.setId === -1 && u.uidMatched)!;
    const baseSetUnique = catalogs.uniques.find((u) => u.setId >= 0)!;
    const baseSet = catalogs.setById.get(baseSetUnique.setId)!;

    const enrichedCatalogs = buildCatalogIndex({
      items: [...catalogs.items],
      uniques: {
        uniques: [
          { ...baseUnique, affixes: ['+175% Enhanced Damage', '+25 to Strength', 'Indestructible'] },
          { ...baseSetUnique, affixes: ['+20 to All Resistance', '+1 to All Spells'] },
        ],
        sets: [
          {
            ...baseSet,
            bonuses: [
              { pieces: 2, lines: ['+50 to Hit Points'] },
              { pieces: 4, lines: ['+15% Chance of Critical Hit', '+30% All Resistance'] },
            ],
          },
        ],
      },
      gems: [...catalogs.gems],
      classes: catalogs.classData,
    });

    const uItem = createUniqueOrSetPkItem(baseUnique, catalogs.itemById.get(baseUnique.baseIdx));
    const uDesc = describeItem(uItem, enrichedCatalogs);
    expect(uDesc.affixLines).toEqual(['+175% Enhanced Damage', '+25 to Strength', 'Indestructible']);
    expect(uDesc.setBonuses).toBeUndefined();

    const sItem = createUniqueOrSetPkItem(
      baseSetUnique,
      catalogs.itemById.get(baseSetUnique.baseIdx),
    );
    const sDesc = describeItem(sItem, enrichedCatalogs);
    expect(sDesc.affixLines).toEqual(['+20 to All Resistance', '+1 to All Spells']);
    expect(sDesc.setBonuses).toEqual([
      { pieces: 2, lines: ['+50 to Hit Points'] },
      { pieces: 4, lines: ['+15% Chance of Critical Hit', '+30% All Resistance'] },
    ]);

    expect(describeItem(createEmptyPkItem(), enrichedCatalogs).affixLines).toEqual([]);
  });

  it('autoSortSaveContainer repacks mixed 2x4, 2x3, 1x3, 2x1, 1x1 items cleanly and survives .ssv round-trip', () => {
    let save = loadSaveArchive(fixtureBytes, 'th4sp_0.ssv');

    // Add a 2x4 Unique weapon into the fixture backpack (which already has 2x3, 1x3, 2x1, and 1x1 items)
    const unique2x4 = catalogs.uniques.find(
      (u) => u.uidMatched && u.setId === -1 && u.w === 2 && u.h === 4,
    )!;
    expect(unique2x4).toBeDefined();
    const spawnRes = spawnItemIntoSave(
      save,
      'invList',
      createUniqueOrSetPkItem(unique2x4, catalogs.itemById.get(unique2x4.baseIdx)),
      catalogs,
    );
    expect(spawnRes.placed).toBe(true);
    save = spawnRes.save;

    const countBefore = save.hero.numInv;
    const itemHashesBefore = save.hero.invList
      .slice(0, countBefore)
      .map((it) => Array.from(pkItemToBytes(it)).join(','))
      .sort();

    const sortRes = autoSortSaveContainer(save, 'invList', catalogs);
    expect(sortRes.sorted).toBe(true);
    save = sortRes.save;

    // Zero items lost, first item is the 2x4 Unique packed at top-left (col=0, row=0)
    expect(save.hero.numInv).toBe(countBefore);
    const itemHashesAfter = save.hero.invList
      .slice(0, save.hero.numInv)
      .map((it) => Array.from(pkItemToBytes(it)).join(','))
      .sort();
    expect(itemHashesAfter).toEqual(itemHashesBefore);

    const firstSize = getItemGridSize(save.hero.invList[0]!, catalogs);
    expect(firstSize).toEqual({ w: 2, h: 4 });
    expect(getItemFootprintInGrid(save.hero.invGrid, 10, 7, 1)).toMatchObject({
      col: 0,
      row: 0,
      w: 2,
      h: 4,
      anchorCol: 0,
      anchorRow: 3,
      hasValidAnchor: true,
    });

    // Full .ssv export -> reload preserves sorted inventory & every bottom-left +id anchor
    const exported = exportSaveArchive(save, { stripSpSession: true, catalogs });
    const reloaded = loadSaveArchive(exported.bytes, exported.fileName);
    expect(reloaded.hero.numInv).toBe(countBefore);
    expect(reloaded.hero.invGrid).toEqual(save.hero.invGrid);
    for (let i = 0; i < reloaded.hero.numInv; i++) {
      expect(getItemFootprintInGrid(reloaded.hero.invGrid, 10, 7, i + 1)?.hasValidAnchor).toBe(
        true,
      );
    }
  });

  it('transferItemBetweenContainers transfers across Backpack -> Shared Stash Tab 3 -> Personal Stash -> Backpack and rolls back when full', () => {
    let save = loadSaveArchive(fixtureBytes, 'th4sp_0.ssv');
    expect(save.hero.gold).toBe(225);

    // InvList[1] in th4sp_0.ssv is the 225 Gold pile
    const goldIndex = save.hero.invList
      .slice(0, save.hero.numInv)
      .findIndex((it) => it.wIndx === 0);
    expect(goldIndex).toBeGreaterThanOrEqual(0);
    const goldBytes = pkItemToBytes(save.hero.invList[goldIndex]!);

    // 1. Backpack -> Shared Stash Page 3 (index 2): hero.gold drops to 0
    const t1 = transferItemBetweenContainers(
      save,
      { container: 'invList', index: goldIndex },
      'sharedStash',
      catalogs,
      2,
    );
    expect(t1.transferred).toBe(true);
    expect(t1.ref).toEqual({ container: 'sharedStash', index: 0, stashPage: 2 });
    expect(t1.save.hero.gold).toBe(0);
    expect(pkItemToBytes(getItemAtRef(t1.save, t1.ref!)!)).toEqual(goldBytes);
    save = t1.save;

    // 2. Shared Stash Page 3 -> Personal Stash
    const t2 = transferItemBetweenContainers(save, t1.ref!, 'personalStash', catalogs);
    expect(t2.transferred).toBe(true);
    expect(t2.ref).toEqual({ container: 'personalStash', index: 0 });
    expect(t2.save.sharedStash!.pages[2]!.items).toHaveLength(0);
    expect(t2.save.personalStash!.items).toHaveLength(1);
    save = t2.save;

    // 3. Personal Stash -> Backpack: hero.gold returns to 225
    const t3 = transferItemBetweenContainers(save, t2.ref!, 'invList', catalogs);
    expect(t3.transferred).toBe(true);
    expect(t3.save.personalStash!.items).toHaveLength(0);
    expect(t3.save.hero.gold).toBe(225);
    save = t3.save;

    // 4. Same-container no-op guard
    const noop = transferItemBetweenContainers(save, t3.ref!, 'invList', catalogs);
    expect(noop.transferred).toBe(false);

    // 5. Rollback when destination is completely full
    const fullPersonal = {
      ...save,
      personalStash: {
        ...save.personalStash!,
        grid: new Array<number>(50).fill(1),
      },
    };
    const blocked = transferItemBetweenContainers(fullPersonal, t3.ref!, 'personalStash', catalogs);
    expect(blocked.transferred).toBe(false);
    expect(blocked.error).toBeDefined();
    expect(blocked.save).toBe(fullPersonal); // atomic: original save reference returned untouched
    expect(blocked.save.hero.gold).toBe(225);
  });

  it('placeDraggedItemInContainer handles same-grid drag and cross-container drag from Paperdoll & Stash to exact (col, row)', () => {
    let save = loadSaveArchive(fixtureBytes, 'th4sp_0.ssv');

    // 1. Cross-container drag from Paperdoll Left Hand (invBody[4], Light Dagger 1x3) -> Backpack exact (col=8, row=2)
    const daggerBytes = pkItemToBytes(save.hero.invBody[4]!);
    const daggerSize = getItemGridSize(save.hero.invBody[4]!, catalogs);
    expect(daggerSize).toEqual({ w: 1, h: 3 });

    const d1 = placeDraggedItemInContainer(
      save,
      { container: 'invBody', index: 4 },
      'invList',
      8,
      2,
      catalogs,
    );
    expect(d1.moved).toBe(true);
    expect(d1.ref?.container).toBe('invList');
    expect(isEmptyPkItem(d1.save.hero.invBody[4]!)).toBe(true);
    expect(pkItemToBytes(getItemAtRef(d1.save, d1.ref!)!)).toEqual(daggerBytes);
    expect(getItemFootprintInGrid(d1.save.hero.invGrid, 10, 7, d1.ref!.index + 1)).toMatchObject({
      col: 8,
      row: 2,
      w: 1,
      h: 3,
      anchorCol: 8,
      anchorRow: 4,
      hasValidAnchor: true,
    });
    save = d1.save;

    // 2. Same-grid drag overlapping its own cells: (8, 2) -> (8, 1)
    const d2 = placeDraggedItemInContainer(save, d1.ref!, 'invList', 8, 1, catalogs);
    expect(d2.moved).toBe(true);
    expect(d2.ref).toEqual(d1.ref);
    expect(getItemFootprintInGrid(d2.save.hero.invGrid, 10, 7, d2.ref!.index + 1)).toMatchObject({
      col: 8,
      row: 1,
      w: 1,
      h: 3,
      anchorCol: 8,
      anchorRow: 3,
      hasValidAnchor: true,
    });
    save = d2.save;

    // 3. Cross-container drag from Backpack -> Shared Stash Tab 1 exact (col=5, row=6) -> Personal Stash exact (col=0, row=1)
    const d3 = placeDraggedItemInContainer(save, d2.ref!, 'sharedStash', 5, 6, catalogs, 0);
    expect(d3.moved).toBe(true);
    expect(d3.ref).toEqual({ container: 'sharedStash', index: 0, stashPage: 0 });
    expect(
      getItemFootprintInGrid(d3.save.sharedStash!.pages[0]!.grid, 10, 13, 1),
    ).toMatchObject({ col: 5, row: 6, w: 1, h: 3, anchorCol: 5, anchorRow: 8, hasValidAnchor: true });
    save = d3.save;

    const d4 = placeDraggedItemInContainer(save, d3.ref!, 'personalStash', 0, 1, catalogs);
    expect(d4.moved).toBe(true);
    expect(d4.ref).toEqual({ container: 'personalStash', index: 0 });
    expect(d4.save.sharedStash!.pages[0]!.items).toHaveLength(0);
    expect(getItemFootprintInGrid(d4.save.personalStash!.grid, 10, 5, 1)).toMatchObject({
      col: 0,
      row: 1,
      w: 1,
      h: 3,
      anchorCol: 0,
      anchorRow: 3,
      hasValidAnchor: true,
    });
    save = d4.save;

    // 4. Blocked drop onto occupied cell in Backpack rolls back atomically (cell (0,0) has Sash)
    const blocked = placeDraggedItemInContainer(save, d4.ref!, 'invList', 0, 0, catalogs);
    expect(blocked.moved).toBe(false);
    expect(blocked.save).toBe(save);
    expect(blocked.save.personalStash!.items).toHaveLength(1);
  });

  it('loads the built-in public/samples/sample_hero.ssv cleanly with 0 sanitizer issues, 10 equipped Uniques, and Midas Finery Set', () => {
    const samplePath = resolve(ROOT, 'public/samples/sample_hero.ssv');
    const sampleBytes = new Uint8Array(readFileSync(samplePath));
    const loaded = loadSaveArchive(sampleBytes, 'sample_hero.ssv');

    expect(loaded.hero.name).toBe('Aurelius');
    expect(loaded.hero.level).toBe(50);
    expect(loaded.hero.pClass).toBe(0);
    expect(loaded.hero.pSubClass1).toBe(3); // Templar
    expect(loaded.hero.gold).toBe(50_000_000);
    expect(loaded.hasSpSessionStreams).toBe(false);
    expect(loaded.additionalHeroData?.unlockedStashTabs).toBe(100);

    // Must pass CheckStatsSanitizer with 0 errors and 0 warnings
    const report = validateHero(loaded.hero, catalogs.classData);
    expect(report.safe).toBe(true);
    expect(report.warnings).toHaveLength(0);

    // 10 standard equipped slots filled (`0..9`), 7 extra trait/GC slots empty (`10..16`)
    for (let s = 0; s < 10; s++) {
      expect(isEmptyPkItem(loaded.hero.invBody[s]!)).toBe(false);
    }
    for (let s = 10; s < 17; s++) {
      expect(isEmptyPkItem(loaded.hero.invBody[s]!)).toBe(true);
    }

    // Left Hand (`invBody[4]`): Gloom Razor with 6x Ruby X sockets
    const weapon = loaded.hero.invBody[4]!;
    const weaponInfo = describeItem(weapon, catalogs);
    expect(weaponInfo.name).toBe('Gloom Razor');
    expect(weaponInfo.isUnique).toBe(true);
    expect(weapon.bExtraSockets).toBe(6);
    expect(weapon.iSockets).toEqual([1247, 1247, 1247, 1247, 1247, 1247]);

    // Shared Stash Page 1: Full 6-piece Midas' Finery Green Set
    const page0Items = loaded.sharedStash?.pages[0]?.items ?? [];
    const midasPieces = page0Items.filter((it) => {
      const info = describeItem(it, catalogs);
      return info.isSet && info.setName === "Midas' Finery";
    });
    expect(midasPieces).toHaveLength(6);
  });

  it('loads the built-in public/samples/sample_bow_archer.ssv cleanly with 0 sanitizer issues, Avalanche 6-socket Bow, and endgame BiS gear', () => {
    const samplePath = resolve(ROOT, 'public/samples/sample_bow_archer.ssv');
    const sampleBytes = new Uint8Array(readFileSync(samplePath));
    const loaded = loadSaveArchive(sampleBytes, 'sample_bow_archer.ssv');

    expect(loaded.hero.name).toBe('Artemis');
    expect(loaded.hero.level).toBe(150);
    expect(loaded.hero.pClass).toBe(1); // Archer
    expect(loaded.hero.pSubClass1).toBe(0);
    expect(loaded.hero.gold).toBe(100_000_000);
    expect(loaded.hero.synergySlots).toEqual([36, 67, 37, 1]);
    expect(loaded.additionalHeroData?.unlockedStashTabs).toBe(100);

    // Must pass CheckStatsSanitizer with 0 errors and 0 warnings
    const report = validateHero(loaded.hero, catalogs.classData);
    expect(report.safe).toBe(true);
    expect(report.warnings).toHaveLength(0);

    // 9 equipped slots (2H Bow in slot 4 -> slot 5 empty; trait-only slots 10..16 empty)
    for (const s of [0, 1, 2, 3, 4, 6, 7, 8, 9]) {
      expect(isEmptyPkItem(loaded.hero.invBody[s]!)).toBe(false);
    }
    expect(isEmptyPkItem(loaded.hero.invBody[5]!)).toBe(true);
    for (let s = 10; s < 17; s++) {
      expect(isEmptyPkItem(loaded.hero.invBody[s]!)).toBe(true);
    }

    // Left Hand (`invBody[4]`): Avalanche (Abyssal Bow) with 3x Chrysolite X + 3x Garnet X
    const bow = loaded.hero.invBody[4]!;
    const bowInfo = describeItem(bow, catalogs);
    expect(bowInfo.name).toBe('Avalanche');
    expect(bowInfo.isUnique).toBe(true);
    expect(bow.bExtraSockets).toBe(6);
    expect(bow.iSockets).toEqual([1357, 1357, 1357, 1337, 1337, 1337]);

    // Weapon Swap Set 2: Deuce Bolter
    const swapBow = loaded.weaponSwap?.items[2]!;
    expect(describeItem(swapBow, catalogs).name).toBe('Deuce Bolter');

    // Shared Stash Page 1: Full Mordessa's Ensemble (4 pcs) + Vidala's Rig (3 pcs)
    const page0Items = loaded.sharedStash?.pages[0]?.items ?? [];
    const mordessaPieces = page0Items.filter((it) => describeItem(it, catalogs).setName === "Mordessa's Ensemble");
    const vidalaPieces = page0Items.filter((it) => describeItem(it, catalogs).setName === "Vidala's Rig");
    expect(mordessaPieces).toHaveLength(4);
    expect(vidalaPieces).toHaveLength(3);
  });

  it('supports global vault search across all containers, equipped Set bonus calculation, and batch Identify / Repair & Recharge', () => {
    const samplePath = resolve(ROOT, 'public/samples/sample_bow_archer.ssv');
    const sampleBytes = new Uint8Array(readFileSync(samplePath));
    let save = loadSaveArchive(sampleBytes, 'sample_bow_archer.ssv');

    // 1. Global search locates Avalanche (equipped), Deuce Bolter (weapon swap), and Vidala's Rig (shared stash)
    const bowHits = searchItemsInSave(save, catalogs, 'Avalanche');
    expect(bowHits.some((r) => r.ref.container === 'invBody' && r.ref.index === 4)).toBe(true);

    const swapHits = searchItemsInSave(save, catalogs, 'Deuce Bolter', 'equipped');
    expect(swapHits.some((r) => r.ref.container === 'weaponSwap' && r.ref.index === 2)).toBe(true);

    const stashSetHits = searchItemsInSave(save, catalogs, 'Vidala', 'sharedStash');
    expect(stashSetHits).toHaveLength(3);
    expect(stashSetHits.every((r) => r.tab === 'stash' && r.ref.stashPage === 0)).toBe(true);

    const socketedHits = searchItemsInSave(save, catalogs, 'Chrysolite', 'socketed');
    expect(socketedHits.length).toBeGreaterThanOrEqual(1);

    // 2. Equipping 2 pieces of Mordessa's Ensemble activates set tracking accurately
    const mordessaInStash = searchItemsInSave(save, catalogs, 'Mordessa', 'sharedStash');
    expect(mordessaInStash.length).toBeGreaterThanOrEqual(2);
    const piece1 = mordessaInStash[0]!.item;
    const piece2 = mordessaInStash[1]!.item;
    save = equipItemToBodySlot(save, 0, piece1);
    save = equipItemToBodySlot(save, 6, piece2);

    const equippedSets = computeEquippedSets(save.hero, catalogs);
    const mordessaSummary = equippedSets.summaries.find(
      (s) => s.setName === "Mordessa's Ensemble",
    );
    expect(mordessaSummary).toBeDefined();
    expect(mordessaSummary!.equippedCount).toBe(2);
    expect(equippedSets.countsBySetId.get(mordessaSummary!.setId)).toBe(2);

    // 3. Mutate items to be unidentified, damaged, and depleted charges; verify maintenance stats + batch fixes
    const bowCopy = clonePkItem(save.hero.invBody[4]!);
    bowCopy.bId = encodeBId(getItemMagical(bowCopy), false);
    bowCopy.iMaxDur = 80;
    bowCopy.iDurability = 12;
    bowCopy.iMaxCharges = 25;
    bowCopy.iCharges = 3;
    save = updateItemAtRef(save, { container: 'invBody', index: 4 }, bowCopy);

    const statsBefore = countSaveMaintenanceStats(save);
    expect(statsBefore.unidentifiedCount).toBeGreaterThanOrEqual(1);
    expect(statsBefore.damagedCount).toBeGreaterThanOrEqual(1);
    expect(statsBefore.depletedChargesCount).toBeGreaterThanOrEqual(1);

    const idRes = identifyAllItemsInSave(save);
    expect(idRes.identifiedCount).toBe(statsBefore.unidentifiedCount);
    save = idRes.save;

    const repRes = repairAndRechargeAllInSave(save);
    expect(repRes.repairedCount).toBe(statsBefore.damagedCount);
    expect(repRes.rechargedCount).toBe(statsBefore.depletedChargesCount);
    save = repRes.save;

    const statsAfter = countSaveMaintenanceStats(save);
    expect(statsAfter.unidentifiedCount).toBe(0);
    expect(statsAfter.damagedCount).toBe(0);
    expect(statsAfter.depletedChargesCount).toBe(0);

    const restoredBow = save.hero.invBody[4]!;
    expect(restoredBow.iDurability).toBe(80);
    expect(restoredBow.iCharges).toBe(25);
  });

  it('resolves all 61 spells and subclass icon overrides in public/sprites/spells_manifest.json (blue + orange)', async () => {
    const mockSpellFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      expect(url).toBe('./sprites/spells_manifest.json');
      const body = readFileSync(resolve(SPRITES_DIR, 'spells_manifest.json'), 'utf-8');
      return new Response(body, { status: 200 });
    };

    const manifest = await loadSpellSpriteManifest('./sprites', mockSpellFetch);
    expect(manifest).not.toBeNull();
    expect(manifest!.version).toBe('0.872');
    expect(manifest!.atlases).toHaveLength(1);
    expect(manifest!.atlases[0]!.file).toBe('spells.webp');

    const spells = catalogs.classData.spells ?? [];
    expect(spells).toHaveLength(61);

    // Every single spell in classes.json must have a valid icon ID present in both blue and orange variants
    for (const sp of spells) {
      expect(typeof sp.icon).toBe('number');
      expect(sp.icon!).toBeGreaterThan(0);
      expect(typeof sp.element).toBe('number');

      const baseIcon = getSpellIconId(sp.id, catalogs);
      expect(baseIcon).toBe(sp.icon);

      const blue = resolveSpellSprite(manifest, baseIcon, './sprites', 'blue');
      const orange = resolveSpellSprite(manifest, baseIcon, './sprites', 'orange');
      expect(blue).not.toBeNull();
      expect(orange).not.toBeNull();
      expect(blue!.url).toBe('./sprites/spells.webp');
      expect(orange!.url).toBe('./sprites/spells.webp');
      expect(blue!.w).toBe(56);
      expect(blue!.h).toBe(56);
      expect(orange!.w).toBe(56);
      expect(orange!.h).toBe(56);
      // Blue and orange frames must occupy distinct coordinates in spells.webp
      expect(blue!.x !== orange!.x || blue!.y !== orange!.y).toBe(true);
    }

    // Verify dynamic GetSpellIcon (0x020088C9) subclass overrides & manifest presence
    const overrideChecks: ReadonlyArray<readonly [number, number, number]> = [
      // Demonologist (sub 10)
      [52, 10, 177],
      [53, 10, 79],
      [54, 10, 164],
      // Necromancer (sub 11)
      [52, 11, 65],
      [53, 11, 31],
      [54, 11, 67],
      // Beastmaster (sub 12)
      [52, 12, 174],
      [53, 12, 133],
      [54, 12, 158],
      // Fury (#22) -> Concentration (100) on Mage subclasses 8..13, Battle Trance (211) on Kensei (15)
      [22, 8, 100],
      [22, 13, 100],
      [22, 15, 211],
      // Standard Warrior (0) uses base Fury icon (34)
      [22, 0, 34],
    ];

    for (const [spellId, subId, expectedIcon] of overrideChecks) {
      const iconId = getSpellIconId(spellId, catalogs, subId);
      expect(iconId).toBe(expectedIcon);
      expect(resolveSpellSprite(manifest, iconId, './sprites', 'blue')).not.toBeNull();
      expect(resolveSpellSprite(manifest, iconId, './sprites', 'orange')).not.toBeNull();
    }
  });
});
