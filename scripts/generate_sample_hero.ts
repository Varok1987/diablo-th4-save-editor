/**
 * Generates `public/samples/sample_hero.ssv` — a genuine, Sanitizer-Safe Lv. 50 Templar
 * showcase save for the 1-click "Try Sample Hero" demo button on the landing page.
 *
 * Run via Vite's SSR loader (no extra runtime dependencies):
 *   node -e "import('vite').then(async ({createServer})=>{const s=await createServer({server:{middlewareMode:true},appType:'custom'});const m=await s.ssrLoadModule('./scripts/generate_sample_hero.ts');await m.main();await s.close();})"
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  autoSortSaveContainer,
  buildCatalogIndex,
  cloneHero,
  createBaseOrGemOrSigilPkItem,
  createEmptyPersonalStash,
  createEmptyPkItem,
  createEmptySharedStash,
  createGemPkItem,
  createUniqueOrSetPkItem,
  displayToFixedPoint,
  equipItemToBodySlot,
  exportSaveArchive,
  getExpBoundsForLevel,
  INVBODY_COUNT,
  INVLIST_COUNT,
  isEmptyPkItem,
  loadSaveArchive,
  PERK_COUNT,
  SIGILLIST_COUNT,
  spawnItemIntoSave,
  SPDLIST_COUNT,
  SPELL_COUNT,
  syncGoldPiles,
  validateHero,
} from '../src/engine/index.ts';
import type { GameCatalogs } from '../src/types/catalog.ts';
import type { LoadedSave, PkItem } from '../src/types/save.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = resolve(__dirname, '..');
const FIXTURE_SSV = resolve(ROOT, 'tests/fixtures/th4sp_0.ssv');
const DATA_DIR = resolve(ROOT, 'public/data');
const OUTPUT_SSV = resolve(ROOT, 'public/samples/sample_hero.ssv');

function loadDiskCatalogs(): GameCatalogs {
  const readJson = (file: string) =>
    JSON.parse(readFileSync(resolve(DATA_DIR, file), 'utf-8'));
  return buildCatalogIndex({
    items: readJson('items.json'),
    uniques: readJson('uniques.json'),
    gems: readJson('gems.json'),
    classes: readJson('classes.json'),
    builds: readJson('builds.json'),
  });
}

function makeUnique(
  catalogs: GameCatalogs,
  uIdx: number,
  seed: bigint,
  gemIds: readonly number[] = [],
): PkItem {
  const u = catalogs.uniqueById.get(uIdx);
  if (!u) {
    throw new Error(`Missing Unique uIdx=${uIdx} in uniques.json`);
  }
  const base = catalogs.itemById.get(u.baseIdx);
  if (!base) {
    throw new Error(`Missing base item id=${u.baseIdx} for Unique "${u.name}"`);
  }
  return createUniqueOrSetPkItem(u, base, {
    iSeed: seed,
    iCreateLvl: Math.max(50, u.minLvl),
    iMF: 350,
    totalSockets: gemIds.length > 0 ? gemIds.length : undefined,
    gemIds: gemIds.length > 0 ? gemIds : undefined,
  });
}

export async function main(): Promise<void> {
  const catalogs = loadDiskCatalogs();
  const fixtureBytes = new Uint8Array(readFileSync(FIXTURE_SSV));
  const initialSave = loadSaveArchive(fixtureBytes, 'sample_hero.ssv');

  const hero = cloneHero(initialSave.hero);

  // 1. Identity & Lv. 50 Templar (pClass=0 Warrior, pSubClass1=3 Templar, pSubClass2=0)
  hero.name = 'Aurelius';
  hero.pClass = 0;
  hero.pSubClass1 = 3;
  hero.pSubClass2 = 0;
  hero.gameMode = 0; // Normal
  hero.level = 50;

  const lv50Bounds = getExpBoundsForLevel(50, hero.gameMode, catalogs.classData);
  if (!lv50Bounds) {
    throw new Error('Failed to compute Lv. 50 XP bounds from classes.json');
  }
  hero.experience = lv50Bounds.minXp + (lv50Bounds.nextLevelXp - lv50Bounds.minXp) / 3n;

  // 2. Synergies & Perks (Gifted #1 + Paladin #83 -> +300 sum cap, +25/+225/+25/+25 stat caps)
  hero.synergySlots = [1, 83, 0, 0];
  hero.gcTraitsMask = 0n;
  hero.perks = new Array<number>(PERK_COUNT).fill(0);
  hero.perks[0] = 10; // Toughness
  hero.perks[1] = 10; // Endurance
  hero.perks[2] = 5; // Fortitude
  hero.perks[114] = 5; // Raise the Bar
  hero.perks[431] = 5; // Thaumaturgy (0x1AF -> +5 Paladin Magic & Sum)
  hero.perks[455] = 4; // Ostentation (0x1C7 -> +16 Sum)

  // 3. Sanitizer-safe Lv. 50 Templar Base Stats (Sum = 900 <= 944, all <= per-stat caps)
  hero.baseStr = 300;
  hero.baseMag = 160;
  hero.baseDex = 220;
  hero.baseVit = 220;
  hero.statPts = 15;
  hero.hpBase = displayToFixedPoint(2400);
  hero.maxHpBase = displayToFixedPoint(2400);
  hero.manaBase = displayToFixedPoint(1200);
  hero.maxManaBase = displayToFixedPoint(1200);
  hero.highestDiffCompleted = 2;
  hero.currentDiff = 2;
  hero.vendorUpgradeLvl = 10;
  hero.monstersKilled = 14820;
  hero.masteries = [10, 12, 10, 8, 10, 6, 8, 5, 8, 6, 5, 8, 8, 5, 6];

  // 4. Valid Lv. 50 Templar Spells (all <= maxSpellLevel 36 and allowed by subclassMask)
  hero.spellLevels = new Array<number>(SPELL_COUNT).fill(0);
  hero.memSpells = 0n;
  const templarSpells: ReadonlyArray<readonly [number, number]> = [
    [2, 30], // Healing
    [3, 25], // Lightning
    [7, 20], // Town Portal
    [8, 20], // Stone Curse
    [11, 30], // Mana Shield
    [13, 25], // Hydra
    [16, 20], // Reflect
    [21, 25], // Golem
    [22, 30], // Fury
    [23, 25], // Teleport
    [31, 36], // Holy Bolt
    [39, 36], // Holy Nova
  ];
  for (const [spellId, lvl] of templarSpells) {
    hero.spellLevels[spellId] = lvl;
    hero.memSpells |= 1n << BigInt(spellId - 1);
  }

  // 5. Clear fixture containers cleanly before populating showcase gear
  hero.invBody = Array.from({ length: INVBODY_COUNT }, () => createEmptyPkItem());
  hero.invList = Array.from({ length: INVLIST_COUNT }, () => createEmptyPkItem());
  hero.invGrid = new Array<number>(INVLIST_COUNT).fill(0);
  hero.numInv = 0;
  hero.spdList = Array.from({ length: SPDLIST_COUNT }, () => createEmptyPkItem());
  hero.sigilList = Array.from({ length: SIGILLIST_COUNT }, () => createEmptyPkItem());
  hero.sigilGrid = new Array<number>(SIGILLIST_COUNT).fill(0);
  hero.numSigils = 0;
  hero.gold = 0;

  // Belt Quick-Slots: 2 Full Healing, 2 Full Mana, 2 Full Rejuvenation
  const potionIds = [2654, 2654, 2655, 2655, 2657, 2657];
  for (let i = 0; i < potionIds.length; i++) {
    const base = catalogs.itemById.get(potionIds[i]!);
    if (base) {
      hero.spdList[i] = createBaseOrGemOrSigilPkItem(base, {
        quality: 'normal',
        iSeed: BigInt(0x10010 + i),
      });
    }
  }

  // Grade X Gem IDs (verified in gems.json)
  const RUBY_X = 1247;
  const SAPPHIRE_X = 1267;
  const AMETHYST_X = 1287;
  const DIAMOND_X = 1297;
  const GARNET_X = 1337;

  // Sync 50,000,000 Gold cleanly into Backpack (1x1 pile <= 100M)
  const goldRes = syncGoldPiles(hero, 50_000_000);
  if (goldRes.actualGold !== 50_000_000) {
    throw new Error(`Expected 50M gold, got ${goldRes.actualGold}`);
  }

  // Assemble clean LoadedSave with 100 unlocked Shared Stash tabs
  let save: LoadedSave = {
    ...initialSave,
    hero,
    personalStash: createEmptyPersonalStash(),
    sharedStash: createEmptySharedStash(),
    additionalHeroData: initialSave.additionalHeroData
      ? {
          ...initialSave.additionalHeroData,
          createdVersion: 'v0.869',
          lastSavedVersion: 'v0.869',
          unlockedStashTabs: 100,
          currentStashTab: 0,
          rawBuffer: initialSave.additionalHeroData.rawBuffer.slice(),
        }
      : null,
    weaponSwap: {
      items: [
        createEmptyPkItem(),
        createEmptyPkItem(),
        makeUnique(catalogs, 42, 0x20042n, [RUBY_X, RUBY_X, RUBY_X, RUBY_X, RUBY_X, RUBY_X]),
        createEmptyPkItem(),
      ],
    },
  };

  // 6. Equip all 10 standard Paperdoll body slots (`0..9`; keep Trait/GC-only slots `10..16` empty!)
  const equippedPlan: ReadonlyArray<{
    readonly slot: number;
    readonly uIdx: number;
    readonly seed: bigint;
    readonly gems?: readonly number[];
  }> = [
    { slot: 0, uIdx: 3811, seed: 0x30000n }, // Head: Crucifier of Souls
    { slot: 1, uIdx: 949, seed: 0x30001n }, // Left Ring 1: Thunderstruck Ring
    { slot: 2, uIdx: 961, seed: 0x30002n }, // Right Ring 1: Destiny Of Chaos
    { slot: 3, uIdx: 15, seed: 0x30003n }, // Right Amulet: The Rising Sun
    {
      slot: 4,
      uIdx: 2342,
      seed: 0x30004n,
      gems: [RUBY_X, RUBY_X, RUBY_X, RUBY_X, RUBY_X, RUBY_X],
    }, // Left Hand: Gloom Razor (6x Ruby X)
    {
      slot: 5,
      uIdx: 1598,
      seed: 0x30005n,
      gems: [DIAMOND_X, DIAMOND_X, DIAMOND_X, DIAMOND_X],
    }, // Right Hand: Vortex of Thunder (4x Diamond X)
    {
      slot: 6,
      uIdx: 2361,
      seed: 0x30006n,
      gems: [SAPPHIRE_X, SAPPHIRE_X, SAPPHIRE_X, SAPPHIRE_X, SAPPHIRE_X, SAPPHIRE_X],
    }, // Chest: Immovable Plate (6x Sapphire X)
    { slot: 7, uIdx: 1236, seed: 0x30007n }, // Belt: The Gift of Immortality
    { slot: 8, uIdx: 2773, seed: 0x30008n }, // Gloves: Doomward Grips
    { slot: 9, uIdx: 1575, seed: 0x30009n }, // Boots: Boots of Thousand Riddles
  ];

  for (const eq of equippedPlan) {
    save = equipItemToBodySlot(save, eq.slot, makeUnique(catalogs, eq.uIdx, eq.seed, eq.gems));
  }

  // 7. Backpack (`invList`): Showcase Uniques, Crafted Sword, & Grade X Gems
  const swordBase = catalogs.items.find(
    (it) => it.iType === 1 && it.iLoc === 1 && it.w === 1 && it.h === 3 && it.maxDur > 0 && it.maxDmg >= 20,
  ) ?? catalogs.items.find((it) => it.iType === 1 && it.maxDur > 0 && it.maxDmg > 0)!;

  const backpackExtras: PkItem[] = [
    makeUnique(catalogs, 42, 0x40001n, [RUBY_X, RUBY_X, RUBY_X, RUBY_X, RUBY_X, RUBY_X]), // Executioner of Hell (6x Ruby X)
    makeUnique(catalogs, 197, 0x40002n, [AMETHYST_X, AMETHYST_X, AMETHYST_X, AMETHYST_X]), // Stormchaser (4x Amethyst X)
    createBaseOrGemOrSigilPkItem(swordBase, {
      quality: 'crafted',
      iSeed: 0x40003n,
      iCreateLvl: 50,
      craftTier: 6,
      craftAffixes: [1, 2, 3, -1, -1],
      totalSockets: 3,
      gemIds: [GARNET_X, GARNET_X, GARNET_X],
    }),
  ];
  for (const gemId of [RUBY_X, SAPPHIRE_X, DIAMOND_X, AMETHYST_X, GARNET_X]) {
    const gemEntry = catalogs.gemByItemId.get(gemId);
    if (!gemEntry) throw new Error(`Missing gem itemId=${gemId}`);
    backpackExtras.push(createGemPkItem(gemEntry, { iSeed: BigInt(0x41000 + gemId) }));
  }

  for (const item of backpackExtras) {
    const res = spawnItemIntoSave(save, 'invList', item, catalogs);
    if (!res.placed) {
      throw new Error(`Failed to place item in Backpack: ${res.error}`);
    }
    save = res.save;
  }
  const sortedInv = autoSortSaveContainer(save, 'invList', catalogs);
  if (sortedInv.sorted) {
    save = sortedInv.save;
  }

  // 8. Sigil Bag (`sigilList`): 4 Rare Boss-Tier Sigils
  for (let i = 0; i < 4; i++) {
    const sigilBase = catalogs.itemById.get(2504 + i)!;
    const sigil = createBaseOrGemOrSigilPkItem(sigilBase, {
      quality: 'rare',
      iSeed: BigInt(0x50001 + i),
      iCreateLvl: 50,
      iMF: 6500,
    });
    const res = spawnItemIntoSave(save, 'sigilList', sigil, catalogs);
    if (!res.placed) {
      throw new Error(`Failed to place Sigil in Sigil Bag: ${res.error}`);
    }
    save = res.save;
  }

  // 9. Personal Stash (`trans`, 10x5): Spare Grade X Gems & Rare Ring/Amulet
  const gradeXGems = catalogs.gems.filter((g) => g.grade === 10);
  for (let i = 0; i < Math.min(6, gradeXGems.length); i++) {
    const res = spawnItemIntoSave(
      save,
      'personalStash',
      createGemPkItem(gradeXGems[i]!, { iSeed: BigInt(0x60001 + i) }),
      catalogs,
    );
    if (res.placed) save = res.save;
  }

  // 10. Shared Stash Page 1 (`spstash` page 0): Full 6-piece Midas' Finery Green Set + Grade X Gems
  const midasSetUIdxs = [1774, 1717, 1622, 1405, 1508, 23];
  for (let i = 0; i < midasSetUIdxs.length; i++) {
    const setPiece = makeUnique(catalogs, midasSetUIdxs[i]!, BigInt(0x70001 + i));
    const res = spawnItemIntoSave(save, 'sharedStash', setPiece, catalogs, 0);
    if (!res.placed) {
      throw new Error(`Failed to place Midas' Finery piece uIdx=${midasSetUIdxs[i]}: ${res.error}`);
    }
    save = res.save;
  }
  for (let i = 0; i < gradeXGems.length; i++) {
    const res = spawnItemIntoSave(
      save,
      'sharedStash',
      createGemPkItem(gradeXGems[i]!, { iSeed: BigInt(0x71001 + i) }),
      catalogs,
      0,
    );
    if (res.placed) save = res.save;
  }
  const sortedShared = autoSortSaveContainer(save, 'sharedStash', catalogs, 0);
  if (sortedShared.sorted) {
    save = sortedShared.save;
  }

  // 11. Strict CheckStatsSanitizer verification — require 0 errors AND 0 warnings!
  const report = validateHero(save.hero, catalogs.classData);
  if (!report.safe || report.warnings.length > 0) {
    throw new Error(
      `Sample hero failed strict sanitizer check (safe=${report.safe}):\n` +
        report.warnings.map((w) => `  [${w.severity}] ${w.code}: ${w.message}`).join('\n'),
    );
  }

  // 12. Export clean Town-ready MPQ v1 archive (SP session streams stripped)
  const exported = exportSaveArchive(save, {
    stripSpSession: true,
    validateGrids: true,
    catalogs,
  });

  mkdirSync(dirname(OUTPUT_SSV), { recursive: true });
  writeFileSync(OUTPUT_SSV, exported.bytes);

  // 13. Independent round-trip verification
  const reloaded = loadSaveArchive(exported.bytes, 'sample_hero.ssv');
  const reloadedReport = validateHero(reloaded.hero, catalogs.classData);
  const equippedCount = reloaded.hero.invBody.filter((it) => !isEmptyPkItem(it)).length;
  const beltCount = reloaded.hero.spdList.filter((it) => !isEmptyPkItem(it)).length;
  const sharedPage0Count = reloaded.sharedStash?.pages[0]?.items.length ?? 0;

  if (!reloadedReport.safe || reloadedReport.warnings.length > 0) {
    throw new Error('Reloaded sample_hero.ssv failed sanitizer check!');
  }

  console.log(
    `Generated ${OUTPUT_SSV} (${exported.bytes.byteLength.toLocaleString()} bytes)\n` +
      `  Hero: ${reloaded.hero.name} · Lv. ${reloaded.hero.level} Templar · ${reloaded.hero.gold.toLocaleString()} Gold\n` +
      `  Sanitizer: SAFE (0 errors, 0 warnings) · Stat Sum ${reloadedReport.statCaps.curSum}/${reloadedReport.statCaps.maxSum}\n` +
      `  Equipped: ${equippedCount}/17 · Belt: ${beltCount}/8 · Backpack: ${reloaded.hero.numInv} · Sigils: ${reloaded.hero.numSigils}\n` +
      `  Personal Stash: ${reloaded.personalStash?.items.length ?? 0} · Shared Page 1: ${sharedPage0Count} · Unlocked Tabs: ${reloaded.additionalHeroData?.unlockedStashTabs}\n` +
      `  Streams (${exported.includedStreams.length}): ${exported.includedStreams.join(', ')}`,
  );
}
