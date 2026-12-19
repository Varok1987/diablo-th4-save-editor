/**
 * Generates built-in showcase saves for the landing page "Try Sample Hero" presets:
 *   1. `public/samples/sample_hero.ssv`        — Aurelius (Lv. 50 Templar, Balanced Showcase)
 *   2. `public/samples/sample_bow_archer.ssv`  — Artemis  (Lv. 150 Archer, Endgame "Avalanche" Bow Build)
 *
 * Run via Vite's SSR loader (no extra runtime dependencies):
 *   node -e "import('vite').then(async ({createServer})=>{const s=await createServer({server:{middlewareMode:true},appType:'custom',logLevel:'silent'});try{const m=await s.ssrLoadModule('./scripts/generate_sample_hero.ts');await m.main();}finally{await s.close();}})"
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
const OUTPUT_TEMPLAR_SSV = resolve(ROOT, 'public/samples/sample_hero.ssv');
const OUTPUT_BOW_SSV = resolve(ROOT, 'public/samples/sample_bow_archer.ssv');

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
  createLvl = 50,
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
    iCreateLvl: Math.max(createLvl, u.minLvl),
    iMF: 350,
    totalSockets: gemIds.length > 0 ? gemIds.length : undefined,
    gemIds: gemIds.length > 0 ? gemIds : undefined,
  });
}

async function generateTemplarSample(catalogs: GameCatalogs, fixtureBytes: Uint8Array): Promise<void> {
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

  mkdirSync(dirname(OUTPUT_TEMPLAR_SSV), { recursive: true });
  writeFileSync(OUTPUT_TEMPLAR_SSV, exported.bytes);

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
    `Generated ${OUTPUT_TEMPLAR_SSV} (${exported.bytes.byteLength.toLocaleString()} bytes)\n` +
      `  Hero: ${reloaded.hero.name} · Lv. ${reloaded.hero.level} Templar · ${reloaded.hero.gold.toLocaleString()} Gold\n` +
      `  Sanitizer: SAFE (0 errors, 0 warnings) · Stat Sum ${reloadedReport.statCaps.curSum}/${reloadedReport.statCaps.maxSum}\n` +
      `  Equipped: ${equippedCount}/17 · Belt: ${beltCount}/8 · Backpack: ${reloaded.hero.numInv} · Sigils: ${reloaded.hero.numSigils}\n` +
      `  Personal Stash: ${reloaded.personalStash?.items.length ?? 0} · Shared Page 1: ${sharedPage0Count} · Unlocked Tabs: ${reloaded.additionalHeroData?.unlockedStashTabs}\n` +
      `  Streams (${exported.includedStreams.length}): ${exported.includedStreams.join(', ')}`,
  );
}

async function generateBowArcherSample(
  catalogs: GameCatalogs,
  fixtureBytes: Uint8Array,
): Promise<void> {
  const initialSave = loadSaveArchive(fixtureBytes, 'sample_bow_archer.ssv');
  const hero = cloneHero(initialSave.hero);

  // 1. Identity & Lv. 150 Archer (pClass=1, pSubClass1=0, pSubClass2=0 -> composite ID 4)
  hero.name = 'Artemis';
  hero.pClass = 1;
  hero.pSubClass1 = 0;
  hero.pSubClass2 = 0;
  hero.gameMode = 0; // Normal
  hero.level = 150;

  const lv150Bounds = getExpBoundsForLevel(150, hero.gameMode, catalogs.classData);
  if (!lv150Bounds) {
    throw new Error('Failed to compute Lv. 150 XP bounds from classes.json');
  }
  hero.experience = lv150Bounds.minXp;

  // 2. Endgame 5-Arrow Crit-Pierce Bow Synergies:
  //    #36 Strafer (5-arrow manual fan), #67 Zealot (-1 frame), #37 Piercing Shot (50% pierce),
  //    #1 Gifted (+25 all max stats -> 275 STR / 825 DEX so every BiS item is equippable natively!)
  hero.synergySlots = [36, 67, 37, 1];
  hero.gcTraitsMask = 0n;

  // 3. Endgame Bow / Crit / Pierce / Defense Perks (all at exact catalog maxRank)
  hero.perks = new Array<number>(PERK_COUNT).fill(0);
  const bowPerks: ReadonlyArray<readonly [number, number]> = [
    [149, 40], // Heavy Draw (+650 bow dmg)
    [34, 40], // Overdraw (+550 ranged dmg)
    [153, 30], // Tempest (+200 bow dmg)
    [150, 12], // Bodkin arrows (66% DFE pierce)
    [132, 20], // Penetration (500 DFE pierce)
    [202, 3], // Ricochet (3 wall bounces)
    [42, 6], // Strong Laterals (+60% side-arrow dmg)
    [18, 15], // Expert Killer (+15% crit)
    [154, 10], // Crippling Strikes (+10% crit)
    [8, 15], // Slayer (+300% crit dmg)
    [174, 20], // Marksman (+25% dmg per tile)
    [13, 30], // Eagle Eye (+300 accuracy)
    [151, 25], // Guided Hand (+250 accuracy)
    [84, 1], // Farsight
    [23, 12], // Lethality (+60% vs Beasts)
    [24, 12], // Purge (+60% vs Undead)
    [25, 12], // Exorcism (+60% vs Demons)
    [173, 15], // Stopping Power (-75% stun threshold)
    [16, 25], // Resistance (+50 all res)
    [0, 25], // Toughness (+50 melee DR)
    [9, 25], // Steel Skin (+50 arrow DR)
    [11, 30], // Unstoppable (+70 stun threshold)
    [110, 25], // War Paint (+75% life)
    [157, 1], // Fighting Stance
  ];
  for (const [perkId, rank] of bowPerks) {
    hero.perks[perkId] = rank;
  }

  // 4. Sanitizer-safe Lv. 150 Archer Base Stats (275/175/825/325 -> sum 1600 <= 1790 cap!)
  hero.baseStr = 275;
  hero.baseMag = 175;
  hero.baseDex = 825;
  hero.baseVit = 325;
  hero.statPts = 20;
  hero.hpBase = displayToFixedPoint(6500);
  hero.maxHpBase = displayToFixedPoint(6500);
  hero.manaBase = displayToFixedPoint(2400);
  hero.maxManaBase = displayToFixedPoint(2400);
  hero.highestDiffCompleted = 8;
  hero.currentDiff = 8;
  hero.vendorUpgradeLvl = 25;
  hero.monstersKilled = 185420;
  hero.masteries = [25, 30, 30, 25, 25, 15, 20, 20, 20, 15, 15, 25, 25, 15, 25];

  // 5. Valid Archer Utility Spells (all <= maxSpellLevel 100 and allowed by Archer subclassMask)
  hero.spellLevels = new Array<number>(SPELL_COUNT).fill(0);
  hero.memSpells = 0n;
  const archerSpells: ReadonlyArray<readonly [number, number]> = [
    [2, 50], // Healing
    [3, 40], // Lightning
    [7, 30], // Town Portal
    [8, 50], // Stone Curse
    [11, 60], // Mana Shield
    [13, 50], // Hydra
    [16, 50], // Reflect
    [21, 60], // Golem
    [22, 60], // Fury
    [23, 50], // Teleport
    [33, 30], // Telekinesis
    [39, 50], // Holy Nova
  ];
  for (const [spellId, lvl] of archerSpells) {
    hero.spellLevels[spellId] = lvl;
    hero.memSpells |= 1n << BigInt(spellId - 1);
  }

  // 6. Clear fixture containers cleanly
  hero.invBody = Array.from({ length: INVBODY_COUNT }, () => createEmptyPkItem());
  hero.invList = Array.from({ length: INVLIST_COUNT }, () => createEmptyPkItem());
  hero.invGrid = new Array<number>(INVLIST_COUNT).fill(0);
  hero.numInv = 0;
  hero.spdList = Array.from({ length: SPDLIST_COUNT }, () => createEmptyPkItem());
  hero.sigilList = Array.from({ length: SIGILLIST_COUNT }, () => createEmptyPkItem());
  hero.sigilGrid = new Array<number>(SIGILLIST_COUNT).fill(0);
  hero.numSigils = 0;
  hero.gold = 0;

  // Belt Quick-Slots: 2 Full Healing, 2 Full Mana, 4 Full Rejuvenation
  const potionIds = [2654, 2654, 2655, 2655, 2657, 2657, 2657, 2657];
  for (let i = 0; i < potionIds.length; i++) {
    const base = catalogs.itemById.get(potionIds[i]!);
    if (base) {
      hero.spdList[i] = createBaseOrGemOrSigilPkItem(base, {
        quality: 'normal',
        iSeed: BigInt(0x110010 + i),
      });
    }
  }

  // Grade X Gem IDs
  const TOPAZ_X = 1277; // Arm: +20% all res
  const DIAMOND_X = 1297; // Arm: +20 melee DR
  const SODALITE_X = 1307; // Wpn: +20% Holy dmg
  const ONYX_X = 1317; // Wpn: +150% wpn dmg | Arm: +20 arrow DR
  const GARNET_X = 1337; // Wpn: +80% crit dmg | Arm: +12% HP
  const CHRYSOLITE_X = 1357; // Wpn: +80 flat dmg (x2 on 2H = +160!)

  const goldRes = syncGoldPiles(hero, 100_000_000);
  if (goldRes.actualGold !== 100_000_000) {
    throw new Error(`Expected 100M gold, got ${goldRes.actualGold}`);
  }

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
        // Weapon Swap Set 2: Deuce Bolter (Demon Boss Melter, 3x Chrysolite X + 3x Garnet X)
        makeUnique(
          catalogs,
          4203,
          0x120042n,
          [CHRYSOLITE_X, CHRYSOLITE_X, CHRYSOLITE_X, GARNET_X, GARNET_X, GARNET_X],
          150,
        ),
        createEmptyPkItem(),
      ],
    },
  };

  // 7. Equip all 9 BiS Bow slots (`invBody[5]` Right Hand empty for 2H Bow!)
  const equippedPlan: ReadonlyArray<{
    readonly slot: number;
    readonly uIdx: number;
    readonly seed: bigint;
    readonly gems?: readonly number[];
  }> = [
    {
      slot: 0,
      uIdx: 3852,
      seed: 0x130000n,
      gems: [DIAMOND_X, DIAMOND_X, DIAMOND_X, ONYX_X, ONYX_X, ONYX_X],
    }, // Head: Disemboweler (+200% wpn dmg, +6% crit, 3x Diamond X + 3x Onyx X)
    { slot: 1, uIdx: 2634, seed: 0x130001n }, // Left Ring 1: Ring of Onslaught (Fastest attack, +200% wpn dmg)
    { slot: 2, uIdx: 2625, seed: 0x130002n }, // Right Ring 1: Pointed Ring (+9% crit, +60% crit dmg)
    { slot: 3, uIdx: 2671, seed: 0x130003n }, // Right Amulet: Pointed Amulet (+9% crit, +60% crit dmg)
    {
      slot: 4,
      uIdx: 4269,
      seed: 0x130004n,
      gems: [CHRYSOLITE_X, CHRYSOLITE_X, CHRYSOLITE_X, GARNET_X, GARNET_X, GARNET_X],
    }, // Left Hand (2H Bow): Avalanche (3x Chrysolite X + 3x Garnet X)
    {
      slot: 6,
      uIdx: 709,
      seed: 0x130006n,
      gems: [TOPAZ_X, TOPAZ_X, TOPAZ_X, TOPAZ_X, TOPAZ_X, TOPAZ_X],
    }, // Chest: Inner Sanctuary (+120% crit dmg, +9% crit, 6x Topaz X = +120% All Res)
    { slot: 7, uIdx: 3979, seed: 0x130007n }, // Belt: Belt of Bleeding Bones (+100% wpn dmg, +6% crit, +25% Armor Piercing)
    { slot: 8, uIdx: 2805, seed: 0x130008n }, // Gloves: Heartstrike (+90% crit dmg, +5% crit)
    { slot: 9, uIdx: 2884, seed: 0x130009n }, // Boots: Greaves of Elation (+80% crit dmg, +6% crit)
  ];

  for (const eq of equippedPlan) {
    save = equipItemToBodySlot(
      save,
      eq.slot,
      makeUnique(catalogs, eq.uIdx, eq.seed, eq.gems, 150),
    );
  }

  // 8. Backpack (`invList`): Alt BiS Swap Bows & Resistance/Utility Swaps (all reqStr <= 275!)
  const backpackExtras: PkItem[] = [
    // Physical-immune shredder: Windchaser (Fastest attack, Knockback, 6x Sodalite X Holy)
    makeUnique(
      catalogs,
      4285,
      0x140001n,
      [SODALITE_X, SODALITE_X, SODALITE_X, SODALITE_X, SODALITE_X, SODALITE_X],
      150,
    ),
    // Knockback Multishot swap: Launcher of Spears (3x Chrysolite X + 3x Garnet X)
    makeUnique(
      catalogs,
      4201,
      0x140002n,
      [CHRYSOLITE_X, CHRYSOLITE_X, CHRYSOLITE_X, GARNET_X, GARNET_X, GARNET_X],
      150,
    ),
    // High-AC Chest swap: Titansteel Sentinel (256-270 AC, +120% wpn dmg, 6x Topaz X)
    makeUnique(
      catalogs,
      3339,
      0x140003n,
      [TOPAZ_X, TOPAZ_X, TOPAZ_X, TOPAZ_X, TOPAZ_X, TOPAZ_X],
      150,
    ),
    // Armor-piercing Helm swap: The Strafer (+12% Armor Piercing, Faster attack)
    makeUnique(catalogs, 226, 0x140004n, [], 150),
    // All-Res Amulet & Ring swaps for Hell/Doom/Inferno
    makeUnique(catalogs, 2675, 0x140005n, [], 150), // Rainbow Runner (+120 All Res)
    makeUnique(catalogs, 2629, 0x140006n, [], 150), // Starstride (+120 All Res)
    // All-Res Gloves swap (str=241 variant) & FHR Boots swap
    makeUnique(catalogs, 4105, 0x140007n, [], 150), // Spellslayers (+85 All Res)
    makeUnique(catalogs, 1238, 0x140008n, [], 150), // Reign of Chaos (Fastest attack + FHR)
  ];

  for (const item of backpackExtras) {
    const res = spawnItemIntoSave(save, 'invList', item, catalogs);
    if (!res.placed) {
      throw new Error(`Failed to place item in Archer Backpack: ${res.error}`);
    }
    save = res.save;
  }
  const sortedInv = autoSortSaveContainer(save, 'invList', catalogs);
  if (sortedInv.sorted) {
    save = sortedInv.save;
  }

  // 9. Sigil Bag (`sigilList`): 6 Rare Boss-Tier Lv. 150 Sigils
  for (let i = 0; i < 6; i++) {
    const sigilBase = catalogs.itemById.get(2504 + (i % 5))!;
    const sigil = createBaseOrGemOrSigilPkItem(sigilBase, {
      quality: 'rare',
      iSeed: BigInt(0x150001 + i),
      iCreateLvl: 150,
      iMF: 6500,
    });
    const res = spawnItemIntoSave(save, 'sigilList', sigil, catalogs);
    if (!res.placed) {
      throw new Error(`Failed to place Sigil in Archer Sigil Bag: ${res.error}`);
    }
    save = res.save;
  }

  // 10. Personal Stash (`trans`, 10x5): Spare BiS Grade X Gem Bank for socket experiments
  const spareGemIds = [
    CHRYSOLITE_X,
    CHRYSOLITE_X,
    CHRYSOLITE_X,
    GARNET_X,
    GARNET_X,
    GARNET_X,
    ONYX_X,
    ONYX_X,
    TOPAZ_X,
    TOPAZ_X,
    DIAMOND_X,
    SODALITE_X,
  ];
  for (let i = 0; i < spareGemIds.length; i++) {
    const gemEntry = catalogs.gemByItemId.get(spareGemIds[i]!)!;
    const res = spawnItemIntoSave(
      save,
      'personalStash',
      createGemPkItem(gemEntry, { iSeed: BigInt(0x160001 + i) }),
      catalogs,
    );
    if (res.placed) save = res.save;
  }

  // 11. Shared Stash Page 1 (`spstash` page 0): Full Mordessa's Ensemble (4 pcs) + Vidala's Rig (3 pcs) + Grade X Gems
  const stashSetUIdxs = [4606, 4607, 4608, 4609, 1981, 1982, 1983];
  for (let i = 0; i < stashSetUIdxs.length; i++) {
    const piece = makeUnique(catalogs, stashSetUIdxs[i]!, BigInt(0x170001 + i), [], 150);
    const res = spawnItemIntoSave(save, 'sharedStash', piece, catalogs, 0);
    if (!res.placed) {
      throw new Error(`Failed to place Set piece uIdx=${stashSetUIdxs[i]}: ${res.error}`);
    }
    save = res.save;
  }
  const gradeXGems = catalogs.gems.filter((g) => g.grade === 10);
  for (let i = 0; i < gradeXGems.length; i++) {
    const res = spawnItemIntoSave(
      save,
      'sharedStash',
      createGemPkItem(gradeXGems[i]!, { iSeed: BigInt(0x171001 + i) }),
      catalogs,
      0,
    );
    if (res.placed) save = res.save;
  }
  const sortedShared = autoSortSaveContainer(save, 'sharedStash', catalogs, 0);
  if (sortedShared.sorted) {
    save = sortedShared.save;
  }

  // 12. Strict CheckStatsSanitizer verification — require 0 errors AND 0 warnings!
  const report = validateHero(save.hero, catalogs.classData);
  if (!report.safe || report.warnings.length > 0) {
    throw new Error(
      `Bow sample hero failed strict sanitizer check (safe=${report.safe}):\n` +
        report.warnings.map((w) => `  [${w.severity}] ${w.code}: ${w.message}`).join('\n'),
    );
  }

  // 13. Export & verify round-trip
  const exported = exportSaveArchive(save, {
    stripSpSession: true,
    validateGrids: true,
    catalogs,
  });

  mkdirSync(dirname(OUTPUT_BOW_SSV), { recursive: true });
  writeFileSync(OUTPUT_BOW_SSV, exported.bytes);

  const reloaded = loadSaveArchive(exported.bytes, 'sample_bow_archer.ssv');
  const reloadedReport = validateHero(reloaded.hero, catalogs.classData);
  const equippedCount = reloaded.hero.invBody.filter((it) => !isEmptyPkItem(it)).length;
  const beltCount = reloaded.hero.spdList.filter((it) => !isEmptyPkItem(it)).length;
  const sharedPage0Count = reloaded.sharedStash?.pages[0]?.items.length ?? 0;

  if (!reloadedReport.safe || reloadedReport.warnings.length > 0) {
    throw new Error('Reloaded sample_bow_archer.ssv failed sanitizer check!');
  }

  console.log(
    `Generated ${OUTPUT_BOW_SSV} (${exported.bytes.byteLength.toLocaleString()} bytes)\n` +
      `  Hero: ${reloaded.hero.name} · Lv. ${reloaded.hero.level} Archer · ${reloaded.hero.gold.toLocaleString()} Gold\n` +
      `  Sanitizer: SAFE (0 errors, 0 warnings) · Stat Sum ${reloadedReport.statCaps.curSum}/${reloadedReport.statCaps.maxSum}\n` +
      `  Equipped: ${equippedCount}/17 · Belt: ${beltCount}/8 · Backpack: ${reloaded.hero.numInv} · Sigils: ${reloaded.hero.numSigils}\n` +
      `  Personal Stash: ${reloaded.personalStash?.items.length ?? 0} · Shared Page 1: ${sharedPage0Count} · Unlocked Tabs: ${reloaded.additionalHeroData?.unlockedStashTabs}\n` +
      `  Streams (${exported.includedStreams.length}): ${exported.includedStreams.join(', ')}`,
  );
}

export async function main(): Promise<void> {
  const catalogs = loadDiskCatalogs();
  const fixtureBytes = new Uint8Array(readFileSync(FIXTURE_SSV));
  await generateTemplarSample(catalogs, fixtureBytes);
  await generateBowArcherSample(catalogs, fixtureBytes);
}
