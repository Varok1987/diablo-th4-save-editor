/**
 * TH4 `CheckStatsSanitizer` (`0x01FD7C1C`), `CheckPlrStats` (`0x01FC7642`),
 * and `ValidateSpellClassMasks` (`0x01FC8B9F`) validator & safe-clamper.
 *
 * Every cap, formula, synergy modifier, and trait override is directly derived from
 * `E:\Diablo\TH4.exe` v0.869 disassembly (Phase 1B Spec Section 4).
 */

import type { ClassData, SubclassEntry } from '../types/catalog';
import type { HeroData } from '../types/save';
import { MAX_SAFE_HERO_GOLD, syncGoldPiles } from './grid';
import { cloneHero, fixedPointToDisplay, getCompositeSubclassId } from './hero';
import { isGoldPkItem, MAX_GOLD_STACK_NORMAL, MAX_GOLD_STACK_SANITIZER } from './pkitem';

export const CLASSIC_GAME_MODE = 9;
export const MAX_LEVEL_NORMAL = 150;
export const MAX_LEVEL_CLASSIC = 50;
export const HARD_STAT_CAP = 4000;
export const STAT_STRIP_FLOOR = 15;
export const MAX_HP_MANA_DISPLAY = 20_000;
export const MAX_HP_MANA_FIXED = 0x138800; // 1,280,000 (20,000 << 6)
export const MAX_SPELL_LEVEL_NORMAL = 100;
export const MAX_SPELL_LEVEL_CLASSIC = 15;

/** Modes using expanded base stat sum `140 + floor(L / 2) + 10*L + floor(2*L / 3)`. */
export const EXPANDED_STAT_SUM_MODES: ReadonlySet<number> = new Set([2, 3, 7, 10]);

export type SanitizerSeverity = 'error' | 'warning' | 'info';

export interface SanitizerWarning {
  readonly code: string;
  readonly field: string;
  readonly severity: SanitizerSeverity;
  readonly message: string;
  readonly current?: number | string;
  readonly limit?: number | string;
}

export interface ExpBounds {
  readonly minXp: bigint;
  /** Recommended safe maximum XP for this level (`nextLevelXp - 1` below cap, `nextLevelXp` at cap). */
  readonly maxXp: bigint;
  /** Exact `ExpLvlsTbl[level]` threshold (`_pNextExper`). */
  readonly nextLevelXp: bigint;
}

export interface StatCapBreakdown {
  readonly compositeSubclassId: number;
  readonly subclassName: string | null;
  readonly maxStr: number;
  readonly maxMag: number;
  readonly maxDex: number;
  readonly maxVit: number;
  readonly curSum: number;
  readonly maxSum: number;
  /** True when Synergy `0x0E` is active (its per-stat Mag/Dex delta reads runtime global `[0x02E2DB00]`). */
  readonly hasSynergy0E: boolean;
}

export interface SanitizerReport {
  /** True when zero `'error'` findings exist (TH4 will not forcibly strip/clamp hero stats on load). */
  readonly safe: boolean;
  readonly maxLevel: number;
  readonly maxSpellLevel: number;
  readonly expBounds: ExpBounds | null;
  readonly statCaps: StatCapBreakdown;
  readonly goldPileSum: number;
  readonly warnings: SanitizerWarning[];
}

export interface ClampResult {
  readonly hero: HeroData;
  readonly changes: string[];
  readonly report: SanitizerReport;
}

function hasSynergy(hero: HeroData, synergyId: number): boolean {
  return (
    hero.synergySlots[0] === synergyId ||
    hero.synergySlots[1] === synergyId ||
    hero.synergySlots[2] === synergyId ||
    hero.synergySlots[3] === synergyId
  );
}

function getPerkRank(hero: HeroData, perkIndex: number): number {
  const rank = hero.perks[perkIndex] ?? 0;
  return rank > 0 ? rank : 0;
}

function clampInt(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.trunc(val)));
}

/** `GetMaxLevel()` (`0x01FF435E`): 150 in normal TH4 modes, 50 in Classic mode (`gameMode === 9`). */
export function getMaxLevel(gameMode: number): number {
  return gameMode === CLASSIC_GAME_MODE ? MAX_LEVEL_CLASSIC : MAX_LEVEL_NORMAL;
}

/** `CheckStatsSanitizer` (`0x01FD7DC2`): `min(3 + floor(2 * L / 3), 100)` (or `15` in Classic). */
export function getMaxSpellLevel(level: number, gameMode: number): number {
  const maxLvl = getMaxLevel(gameMode);
  const clampedLvl = clampInt(level, 1, maxLvl);
  const baseCap = gameMode === CLASSIC_GAME_MODE ? MAX_SPELL_LEVEL_CLASSIC : MAX_SPELL_LEVEL_NORMAL;
  return Math.min(3 + Math.floor((2 * clampedLvl) / 3), baseCap);
}

/** Compute exact XP bounds `[ExpLvlsTbl[L-1], ExpLvlsTbl[L]]` for level `L`. */
export function getExpBoundsForLevel(
  level: number,
  gameMode: number,
  classData?: ClassData | null,
): ExpBounds | null {
  if (!classData) {
    return null;
  }
  const table = gameMode === CLASSIC_GAME_MODE ? classData.expClassic : classData.expNormal;
  const maxLvl = getMaxLevel(gameMode);
  const clampedLvl = clampInt(level, 1, maxLvl);
  if (table.length <= clampedLvl) {
    return null;
  }

  const minXp = BigInt(Math.max(0, Math.trunc(table[clampedLvl - 1] ?? 0)));
  const nextLevelXp = BigInt(Math.max(0, Math.trunc(table[clampedLvl] ?? 0)));
  const maxXp = clampedLvl < maxLvl && nextLevelXp > minXp ? nextLevelXp - 1n : nextLevelXp;
  return { minXp, maxXp, nextLevelXp };
}

/** Resolve the character level (`1..maxLevel`) corresponding to a given XP total. */
export function getLevelForExp(
  experience: bigint,
  gameMode: number,
  classData?: ClassData | null,
): number {
  if (!classData) {
    return 1;
  }
  const table = gameMode === CLASSIC_GAME_MODE ? classData.expClassic : classData.expNormal;
  const maxLvl = getMaxLevel(gameMode);
  const xp = experience < 0n ? 0n : experience;

  let lvl = 1;
  for (let i = 1; i < maxLvl && i < table.length; i++) {
    if (xp >= BigInt(Math.trunc(table[i] ?? 0))) {
      lvl = i + 1;
    } else {
      break;
    }
  }
  return lvl;
}

/**
 * Exact `CheckPlrStats` (`0x01FC779D..0x01FC7CFD`) total base stat sum cap (`maxSum`).
 * Exceeding `maxSum` causes TH4 to actively strip base stats down toward 15!
 */
export function computeMaxBaseStatSum(hero: HeroData): number {
  const maxLvl = getMaxLevel(hero.gameMode);
  const L = clampInt(hero.level, 1, maxLvl);

  // Override: GC Trait `0x4000000` -> 2810 (`0xAFA`), Classic mode -> 460 (`0x1CC`)
  if ((hero.gcTraitsMask & 0x4000000n) !== 0n) {
    return 2810;
  }
  if (hero.gameMode === CLASSIC_GAME_MODE) {
    return 460;
  }

  let maxSum = EXPANDED_STAT_SUM_MODES.has(hero.gameMode) ? 140 + Math.floor(L / 2) : 90;
  maxSum += 10 * L + Math.floor((2 * L) / 3);

  const syn53Bonus = hasSynergy(hero, 0x53) ? 200 + getPerkRank(hero, 0x1af) : 0;

  if (hasSynergy(hero, 0x4d)) maxSum += 40;
  if (hasSynergy(hero, 0x01)) maxSum += 100;
  if (hasSynergy(hero, 0x67)) maxSum += 100;
  if (hasSynergy(hero, 0x53)) maxSum += syn53Bonus;
  if (hasSynergy(hero, 0x09)) maxSum += 40;
  if (hasSynergy(hero, 0x0e)) maxSum += 150;
  if (hasSynergy(hero, 0x5e)) maxSum += 100;
  if ((hero.gcTraitsMask & 0x100n) !== 0n) maxSum += 140;
  if ((hero.gcTraitsMask & 0x8000000n) !== 0n) maxSum += 200;

  if (hasSynergy(hero, 0x46)) {
    const cap46 = 1400 + syn53Bonus;
    if (maxSum > cap46) {
      maxSum = cap46;
    }
    maxSum += getPerkRank(hero, 0x72);
  }

  maxSum += 4 * getPerkRank(hero, 0x1c7);
  return maxSum;
}

/**
 * Exact `GetMaxStats` (`0x01FC50C0`) per-stat caps + `computeMaxBaseStatSum`.
 */
export function computeMaxStats(
  hero: HeroData,
  classData?: ClassData | null,
): StatCapBreakdown {
  const compositeSubclassId = getCompositeSubclassId(hero.pClass, hero.pSubClass1, hero.pSubClass2);
  const subEntry: SubclassEntry | undefined = classData?.subclasses.find(
    (s) => s.id === compositeSubclassId,
  );

  let maxStr = subEntry ? subEntry.maxStats[0] : HARD_STAT_CAP;
  let maxMag = subEntry ? subEntry.maxStats[1] : HARD_STAT_CAP;
  let maxDex = subEntry ? subEntry.maxStats[2] : HARD_STAT_CAP;
  let maxVit = subEntry ? subEntry.maxStats[3] : HARD_STAT_CAP;

  // Base cap overrides from active Synergies
  if (hasSynergy(hero, 0x57)) {
    [maxStr, maxMag, maxDex, maxVit] = [475, 150, 475, 400];
  }
  if (hasSynergy(hero, 0x59) || hasSynergy(hero, 0x69)) {
    [maxStr, maxMag, maxDex, maxVit] = [600, 50, 400, 450];
  }
  if (hasSynergy(hero, 0x40)) {
    [maxStr, maxMag, maxDex, maxVit] = [300, 400, 500, 300];
  }
  if (hasSynergy(hero, 0x46)) {
    [maxStr, maxMag, maxDex, maxVit] = [900, 900, 900, 900];
  }

  // Additive synergy modifiers
  if (hasSynergy(hero, 0x01)) {
    maxStr += 25;
    maxMag += 25;
    maxDex += 25;
    maxVit += 25;
  }
  if (hasSynergy(hero, 0x09)) {
    maxDex += 40;
  }
  if (hasSynergy(hero, 0x5e)) {
    maxDex += 100;
  }
  if (hasSynergy(hero, 0x0c)) {
    maxStr += 150;
    maxDex -= 150;
  }
  if (hasSynergy(hero, 0x0d)) {
    maxVit -= 50;
  }
  if (hasSynergy(hero, 0x53)) {
    maxMag += 200 + getPerkRank(hero, 0x1af);
  }
  if (hasSynergy(hero, 0x56)) {
    maxMag += 40;
    maxVit -= 40;
  }
  if (hasSynergy(hero, 0x64)) {
    maxStr -= 100;
    maxVit += 100;
  }
  if (hasSynergy(hero, 0x67)) {
    maxVit += 100;
  }

  // GC Trait flags (`hero.gcTraitsMask`)
  if ((hero.gcTraitsMask & 0x100n) !== 0n) {
    maxStr -= 200;
    maxMag += 225;
    maxDex += 125;
  }
  if ((hero.gcTraitsMask & 0x4000000n) !== 0n) {
    [maxStr, maxMag, maxDex, maxVit] = [1800, 10, 500, 500];
  }
  if ((hero.gcTraitsMask & 0x8000000n) !== 0n) {
    [maxStr, maxMag, maxDex, maxVit] = [850, 25, 125, 700];
  }

  maxStr = clampInt(maxStr, 0, HARD_STAT_CAP);
  maxMag = clampInt(maxMag, 0, HARD_STAT_CAP);
  maxDex = clampInt(maxDex, 0, HARD_STAT_CAP);
  maxVit = clampInt(maxVit, 0, HARD_STAT_CAP);

  const curSum = hero.baseStr + hero.baseMag + hero.baseDex + hero.baseVit;
  const maxSum = computeMaxBaseStatSum(hero);

  return {
    compositeSubclassId,
    subclassName: subEntry?.name ?? null,
    maxStr,
    maxMag,
    maxDex,
    maxVit,
    curSum,
    maxSum,
    hasSynergy0E: hasSynergy(hero, 0x0e),
  };
}

/**
 * Run all TH4 `CheckStatsSanitizer`, `CheckPlrStats`, and `ValidateSpellClassMasks`
 * checks against `hero` and return structured warnings & cap breakdowns.
 */
export function validateHero(
  hero: HeroData,
  classData?: ClassData | null,
): SanitizerReport {
  const warnings: SanitizerWarning[] = [];
  const maxLevel = getMaxLevel(hero.gameMode);
  const maxSpellLevel = getMaxSpellLevel(hero.level, hero.gameMode);
  const expBounds = getExpBoundsForLevel(hero.level, hero.gameMode, classData);
  const statCaps = computeMaxStats(hero, classData);

  // 1. Level check
  if (hero.level < 1 || hero.level > maxLevel) {
    warnings.push({
      code: 'LEVEL_OUT_OF_RANGE',
      field: 'level',
      severity: 'error',
      message: `Level ${hero.level} is outside allowed range [1, ${maxLevel}] for game mode ${hero.gameMode}.`,
      current: hero.level,
      limit: maxLevel,
    });
  }

  // 2. Experience check
  if (hero.experience < 0n) {
    warnings.push({
      code: 'XP_NEGATIVE',
      field: 'experience',
      severity: 'error',
      message: `Experience cannot be negative (${hero.experience.toString()}).`,
      current: hero.experience.toString(),
      limit: '0',
    });
  } else if (expBounds) {
    if (hero.experience > expBounds.nextLevelXp) {
      warnings.push({
        code: 'XP_ABOVE_NEXT_LEVEL',
        field: 'experience',
        severity: 'error',
        message: `Experience (${hero.experience.toString()}) exceeds next-level cap (${expBounds.nextLevelXp.toString()}) and will be clamped by CheckStatsSanitizer.`,
        current: hero.experience.toString(),
        limit: expBounds.nextLevelXp.toString(),
      });
    } else if (hero.experience < expBounds.minXp) {
      warnings.push({
        code: 'XP_BELOW_LEVEL_FLOOR',
        field: 'experience',
        severity: 'warning',
        message: `Experience (${hero.experience.toString()}) is below Level ${hero.level} minimum (${expBounds.minXp.toString()}).`,
        current: hero.experience.toString(),
        limit: expBounds.minXp.toString(),
      });
    }
  }

  // 3. Individual Base Stat checks (`CheckPlrStats` [0, 4000] & `CheckStatsSanitizer` `GetMaxStats`)
  const statChecks: ReadonlyArray<{
    field: 'baseStr' | 'baseMag' | 'baseDex' | 'baseVit';
    label: string;
    value: number;
    cap: number;
  }> = [
    { field: 'baseStr', label: 'Strength', value: hero.baseStr, cap: statCaps.maxStr },
    { field: 'baseMag', label: 'Magic', value: hero.baseMag, cap: statCaps.maxMag },
    { field: 'baseDex', label: 'Dexterity', value: hero.baseDex, cap: statCaps.maxDex },
    { field: 'baseVit', label: 'Vitality', value: hero.baseVit, cap: statCaps.maxVit },
  ];

  for (const s of statChecks) {
    if (s.value < 0) {
      warnings.push({
        code: 'STAT_NEGATIVE',
        field: s.field,
        severity: 'error',
        message: `Base ${s.label} (${s.value}) is negative and will be clamped to 0.`,
        current: s.value,
        limit: 0,
      });
    } else if (s.value > HARD_STAT_CAP) {
      warnings.push({
        code: 'STAT_EXCEEDS_HARD_CAP',
        field: s.field,
        severity: 'error',
        message: `Base ${s.label} (${s.value}) exceeds hard engine cap (${HARD_STAT_CAP}).`,
        current: s.value,
        limit: HARD_STAT_CAP,
      });
    } else if (s.value > s.cap) {
      warnings.push({
        code: 'STAT_EXCEEDS_SUBCLASS_CAP',
        field: s.field,
        severity: 'error',
        message: `Base ${s.label} (${s.value}) exceeds ${statCaps.subclassName ?? `subclass #${statCaps.compositeSubclassId}`} cap (${s.cap}) and will be clamped on load.`,
        current: s.value,
        limit: s.cap,
      });
    }
  }

  // 4. Total Base Stat Sum cap (`CheckPlrStats` `0x01FC779D`)
  if (statCaps.curSum > statCaps.maxSum) {
    warnings.push({
      code: 'STAT_SUM_EXCEEDS_CAP',
      field: 'baseStats',
      severity: 'error',
      message: `Total base stats (${statCaps.curSum}) exceed CheckPlrStats cap (${statCaps.maxSum}); TH4 will strip stats down toward ${STAT_STRIP_FLOOR}!`,
      current: statCaps.curSum,
      limit: statCaps.maxSum,
    });
  }

  // 5. HP & Mana fixed-point caps (`<= 0x138800` = 20,000 display)
  const hpManaChecks: ReadonlyArray<{
    field: 'hpBase' | 'maxHpBase' | 'manaBase' | 'maxManaBase';
    label: string;
    raw: number;
  }> = [
    { field: 'hpBase', label: 'Current HP', raw: hero.hpBase },
    { field: 'maxHpBase', label: 'Max HP', raw: hero.maxHpBase },
    { field: 'manaBase', label: 'Current Mana', raw: hero.manaBase },
    { field: 'maxManaBase', label: 'Max Mana', raw: hero.maxManaBase },
  ];

  for (const v of hpManaChecks) {
    if (v.raw < 0) {
      warnings.push({
        code: 'VITAL_NEGATIVE',
        field: v.field,
        severity: 'error',
        message: `${v.label} (${fixedPointToDisplay(v.raw)}) cannot be negative.`,
        current: fixedPointToDisplay(v.raw),
        limit: 0,
      });
    } else if (v.raw > MAX_HP_MANA_FIXED) {
      warnings.push({
        code: 'VITAL_EXCEEDS_CAP',
        field: v.field,
        severity: 'error',
        message: `${v.label} (${fixedPointToDisplay(v.raw)}) exceeds CheckPlrStats cap (${MAX_HP_MANA_DISPLAY}).`,
        current: fixedPointToDisplay(v.raw),
        limit: MAX_HP_MANA_DISPLAY,
      });
    }
  }

  // 6. Gold piles & `_pGold` sync (`CheckStatsSanitizer` `0x01FD7C9C` & `CalculateGold` `0x01E2CD6C`)
  let goldPileSum = 0;
  for (let i = 0; i < hero.spdList.length; i++) {
    const item = hero.spdList[i];
    if (item && isGoldPkItem(item)) {
      if (item.ivalue < 0 || item.ivalue > MAX_GOLD_STACK_SANITIZER) {
        warnings.push({
          code: 'GOLD_PILE_EXCEEDS_CAP',
          field: `spdList[${i}]`,
          severity: 'error',
          message: `Belt gold pile #${i} (${item.ivalue}) exceeds sanitizer cap (${MAX_GOLD_STACK_SANITIZER}).`,
          current: item.ivalue,
          limit: MAX_GOLD_STACK_SANITIZER,
        });
      }
      goldPileSum += Math.max(0, item.ivalue);
    }
  }

  const activeInv = Math.min(Math.max(0, hero.numInv), hero.invList.length);
  for (let i = 0; i < activeInv; i++) {
    const item = hero.invList[i];
    if (item && isGoldPkItem(item)) {
      if (item.ivalue < 0) {
        warnings.push({
          code: 'GOLD_PILE_NEGATIVE',
          field: `invList[${i}]`,
          severity: 'error',
          message: `Inventory gold pile #${i} has negative amount (${item.ivalue}).`,
          current: item.ivalue,
          limit: 0,
        });
      } else if (item.ivalue > MAX_GOLD_STACK_SANITIZER) {
        warnings.push({
          code: 'GOLD_PILE_EXCEEDS_CAP',
          field: `invList[${i}]`,
          severity: 'error',
          message: `Inventory gold pile #${i} (${item.ivalue.toLocaleString()}) exceeds CheckStatsSanitizer cap (${MAX_GOLD_STACK_SANITIZER.toLocaleString()}).`,
          current: item.ivalue,
          limit: MAX_GOLD_STACK_SANITIZER,
        });
      } else if (item.ivalue > MAX_GOLD_STACK_NORMAL) {
        warnings.push({
          code: 'GOLD_PILE_ABOVE_NORMAL_STACK',
          field: `invList[${i}]`,
          severity: 'warning',
          message: `Inventory gold pile #${i} (${item.ivalue.toLocaleString()}) exceeds normal in-game pile limit (${MAX_GOLD_STACK_NORMAL.toLocaleString()}).`,
          current: item.ivalue,
          limit: MAX_GOLD_STACK_NORMAL,
        });
      }
      goldPileSum += Math.max(0, item.ivalue);
    }
  }

  if (hero.gold !== goldPileSum) {
    warnings.push({
      code: 'GOLD_DESYNC_WITH_PILES',
      field: 'gold',
      severity: 'warning',
      message: `Hero gold (${hero.gold.toLocaleString()}) does not match sum of gold piles (${goldPileSum.toLocaleString()}); CalculateGold will overwrite hero.gold on load.`,
      current: hero.gold,
      limit: goldPileSum,
    });
  }

  // 7. Spells (`CheckStatsSanitizer` `0x01FD7DC2` & `ValidateSpellClassMasks` `0x01FC8B9F`)
  const spellById = new Map(classData?.spells?.map((sp) => [sp.id, sp]) ?? []);
  const subBit = (1 << statCaps.compositeSubclassId) >>> 0;

  for (let id = 1; id < hero.spellLevels.length; id++) {
    const splLvl = hero.spellLevels[id] ?? 0;
    const isMemorized = id <= 64 && (hero.memSpells & (1n << BigInt(id - 1))) !== 0n;

    if (splLvl > maxSpellLevel) {
      warnings.push({
        code: 'SPELL_LEVEL_EXCEEDS_CAP',
        field: `spellLevels[${id}]`,
        severity: 'error',
        message: `Spell #${id} level (${splLvl}) exceeds level-gated cap (${maxSpellLevel}).`,
        current: splLvl,
        limit: maxSpellLevel,
      });
    }

    const spellMeta = spellById.get(id);
    if (spellMeta && (splLvl > 0 || isMemorized)) {
      const allowed =
        spellMeta.bookId !== -1 && (((spellMeta.subclassMask >>> 0) & subBit) !== 0);
      if (!allowed) {
        warnings.push({
          code: 'SPELL_DISALLOWED_FOR_SUBCLASS',
          field: `spellLevels[${id}]`,
          severity: 'error',
          message: `Spell "${spellMeta.name}" (#${id}) is disallowed for subclass #${statCaps.compositeSubclassId} and will be cleared on load.`,
          current: splLvl,
          limit: 0,
        });
      }
    }
  }

  const safe = warnings.every((w) => w.severity !== 'error');
  return {
    safe,
    maxLevel,
    maxSpellLevel,
    expBounds,
    statCaps,
    goldPileSum,
    warnings,
  };
}

/**
 * Return a safely clamped clone of `hero` that satisfies every TH4 sanitizer invariant
 * (`CheckStatsSanitizer`, `CheckPlrStats`, `CalculateGold`, `ValidateSpellClassMasks`).
 */
export function clampToSafe(
  hero: HeroData,
  classData?: ClassData | null,
): ClampResult {
  const safeHero = cloneHero(hero);
  const changes: string[] = [];

  // 1. Level
  const maxLvl = getMaxLevel(safeHero.gameMode);
  const clampedLevel = clampInt(safeHero.level, 1, maxLvl);
  if (clampedLevel !== safeHero.level) {
    changes.push(`Clamped level ${safeHero.level} -> ${clampedLevel}`);
    safeHero.level = clampedLevel;
  }

  // 2. Experience
  const expBounds = getExpBoundsForLevel(safeHero.level, safeHero.gameMode, classData);
  if (safeHero.experience < 0n) {
    changes.push(`Clamped negative experience ${safeHero.experience} -> 0`);
    safeHero.experience = 0n;
  }
  if (expBounds) {
    if (safeHero.experience < expBounds.minXp) {
      changes.push(
        `Raised experience ${safeHero.experience} -> ${expBounds.minXp} (Lv ${safeHero.level} floor)`,
      );
      safeHero.experience = expBounds.minXp;
    } else if (safeHero.experience > expBounds.maxXp) {
      changes.push(
        `Clamped experience ${safeHero.experience} -> ${expBounds.maxXp} (Lv ${safeHero.level} ceiling)`,
      );
      safeHero.experience = expBounds.maxXp;
    }
  }

  // 3. Individual Base Stats
  const caps = computeMaxStats(safeHero, classData);
  const clampStat = (
    field: 'baseStr' | 'baseMag' | 'baseDex' | 'baseVit',
    cap: number,
  ) => {
    const next = clampInt(safeHero[field], 0, Math.min(cap, HARD_STAT_CAP));
    if (next !== safeHero[field]) {
      changes.push(`Clamped ${field} ${safeHero[field]} -> ${next}`);
      safeHero[field] = next;
    }
  };
  clampStat('baseStr', caps.maxStr);
  clampStat('baseMag', caps.maxMag);
  clampStat('baseDex', caps.maxDex);
  clampStat('baseVit', caps.maxVit);

  // 4. Total Base Stat Sum cap (`CheckPlrStats` strips down toward 15)
  let curSum = safeHero.baseStr + safeHero.baseMag + safeHero.baseDex + safeHero.baseVit;
  const maxSum = caps.maxSum;
  if (curSum > maxSum) {
    const beforeSum = curSum;
    let excess = curSum - maxSum;
    const statFields: Array<'baseStr' | 'baseMag' | 'baseDex' | 'baseVit'> = [
      'baseStr',
      'baseMag',
      'baseDex',
      'baseVit',
    ];

    // First pass: trim stats above STAT_STRIP_FLOOR (15), largest first
    while (excess > 0) {
      let reducedInPass = false;
      statFields.sort((a, b) => safeHero[b] - safeHero[a]);
      for (const f of statFields) {
        if (excess <= 0) break;
        if (safeHero[f] > STAT_STRIP_FLOOR) {
          safeHero[f] -= 1;
          excess -= 1;
          reducedInPass = true;
        }
      }
      if (!reducedInPass) {
        // Fallback if maxSum < 4 * 15: trim down toward 0
        for (const f of statFields) {
          if (excess <= 0) break;
          if (safeHero[f] > 0) {
            safeHero[f] -= 1;
            excess -= 1;
            reducedInPass = true;
          }
        }
      }
      if (!reducedInPass) break;
    }
    curSum = safeHero.baseStr + safeHero.baseMag + safeHero.baseDex + safeHero.baseVit;
    changes.push(`Reduced total base stats ${beforeSum} -> ${curSum} (cap ${maxSum})`);
  }

  // 5. HP & Mana fixed-point caps
  const clampVital = (field: 'hpBase' | 'maxHpBase' | 'manaBase' | 'maxManaBase') => {
    const next = clampInt(safeHero[field], 0, MAX_HP_MANA_FIXED);
    if (next !== safeHero[field]) {
      changes.push(
        `Clamped ${field} ${fixedPointToDisplay(safeHero[field])} -> ${fixedPointToDisplay(next)}`,
      );
      safeHero[field] = next;
    }
  };
  clampVital('maxHpBase');
  clampVital('hpBase');
  clampVital('maxManaBase');
  clampVital('manaBase');
  if (safeHero.hpBase > safeHero.maxHpBase) {
    safeHero.hpBase = safeHero.maxHpBase;
    changes.push(`Clamped hpBase to maxHpBase (${fixedPointToDisplay(safeHero.maxHpBase)})`);
  }
  if (safeHero.manaBase > safeHero.maxManaBase) {
    safeHero.manaBase = safeHero.maxManaBase;
    changes.push(`Clamped manaBase to maxManaBase (${fixedPointToDisplay(safeHero.maxManaBase)})`);
  }

  // 6. Gold piles & sync (only re-sync if a pile exceeds cap or gold mismatches piles)
  let needsGoldSync = false;
  let pileSum = 0;
  for (let i = 0; i < safeHero.spdList.length; i++) {
    const item = safeHero.spdList[i];
    if (item && isGoldPkItem(item)) {
      if (item.ivalue < 0 || item.ivalue > MAX_GOLD_STACK_NORMAL) {
        needsGoldSync = true;
      }
      pileSum += Math.max(0, Math.min(item.ivalue, MAX_GOLD_STACK_SANITIZER));
    }
  }
  const activeInv = Math.min(Math.max(0, safeHero.numInv), safeHero.invList.length);
  for (let i = 0; i < activeInv; i++) {
    const item = safeHero.invList[i];
    if (item && isGoldPkItem(item)) {
      if (item.ivalue < 0 || item.ivalue > MAX_GOLD_STACK_NORMAL) {
        needsGoldSync = true;
      }
      pileSum += Math.max(0, Math.min(item.ivalue, MAX_GOLD_STACK_SANITIZER));
    }
  }
  if (needsGoldSync || safeHero.gold !== pileSum) {
    const target = Math.min(
      Math.max(0, safeHero.gold || pileSum),
      MAX_SAFE_HERO_GOLD,
    );
    const syncRes = syncGoldPiles(safeHero, target);
    changes.push(
      `Synced gold piles to ${syncRes.actualGold.toLocaleString()} across ${syncRes.pileCount} pile(s)`,
    );
  }

  // 7. Spells
  const maxSplLvl = getMaxSpellLevel(safeHero.level, safeHero.gameMode);
  const spellById = new Map(classData?.spells?.map((sp) => [sp.id, sp]) ?? []);
  const subBit = (1 << caps.compositeSubclassId) >>> 0;

  for (let id = 1; id < safeHero.spellLevels.length; id++) {
    const curLvl = safeHero.spellLevels[id] ?? 0;
    const spellMeta = spellById.get(id);
    const disallowed =
      spellMeta !== undefined &&
      (spellMeta.bookId === -1 || ((spellMeta.subclassMask >>> 0) & subBit) === 0);

    if (disallowed) {
      const hadBit = id <= 64 && (safeHero.memSpells & (1n << BigInt(id - 1))) !== 0n;
      if (curLvl > 0 || hadBit) {
        safeHero.spellLevels[id] = 0;
        if (id <= 64) {
          safeHero.memSpells &= ~(1n << BigInt(id - 1));
        }
        changes.push(`Cleared disallowed spell "${spellMeta.name}" (#${id})`);
      }
    } else if (curLvl > maxSplLvl) {
      safeHero.spellLevels[id] = maxSplLvl;
      changes.push(`Clamped spell #${id} level ${curLvl} -> ${maxSplLvl}`);
    }
  }

  const report = validateHero(safeHero, classData);
  return { hero: safeHero, changes, report };
}
