import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Eraser,
  Info,
  Layers,
  Minus,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import { SpellSprite } from '@/components/ItemSprite';
import { StonePanel } from '@/components/StonePanel';
import {
  PERK_COUNT,
  cloneHero,
  getCompositeSubclassId,
  getSubclassTriple,
} from '@/engine/hero';
import type { SanitizerReport } from '@/engine/sanitizer';
import type {
  GameCatalogs,
  GcTraitEntry,
  PerkEntry,
  SpellEntry,
  SynergyEntry,
} from '@/types/catalog';
import type { HeroData } from '@/types/save';

export interface BuildsPanelProps {
  hero: HeroData;
  catalogs: GameCatalogs | null;
  report: SanitizerReport;
  onHeroChange: (nextHero: HeroData) => void;
}

type BuildSubTabId = 'spells' | 'synergies' | 'gcTraits' | 'perks';
type SynergySlotIndex = 0 | 1 | 2 | 3;

const SYNERGY_SLOT_INDICES: readonly SynergySlotIndex[] = [0, 1, 2, 3];
const CLASS_NAMES: readonly string[] = ['Warrior', 'Archer', 'Mage', 'Monk', 'Rogue', 'Savage'];
const PERKS_PAGE_SIZE = 50;
const MAX_SPELL_INPUT = 100;
const MAX_PERK_INT8 = 127;
const U64_MAX = 0xffffffffffffffffn;

function clampNum(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.trunc(val)));
}

function parseSafeInt(raw: string, fallback: number): number {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === '-') return fallback;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function formatHexByte(id: number): string {
  return `0x${(id & 0xff).toString(16).toUpperCase().padStart(2, '0')}`;
}

function formatHexId(id: number): string {
  return `0x${Math.max(0, id).toString(16).toUpperCase()}`;
}

function formatHexU64(mask: bigint): string {
  const u64 = BigInt.asUintN(64, mask);
  return `0x${u64.toString(16).toUpperCase().padStart(16, '0')}`;
}

function popcount64(mask: bigint): number {
  let v = BigInt.asUintN(64, mask);
  let count = 0;
  while (v !== 0n) {
    v &= v - 1n;
    count += 1;
  }
  return count;
}

function getActiveBitIndices64(mask: bigint): number[] {
  const u64 = BigInt.asUintN(64, mask);
  const bits: number[] = [];
  for (let bit = 0; bit < 64; bit++) {
    if ((u64 & (1n << BigInt(bit))) !== 0n) {
      bits.push(bit);
    }
  }
  return bits;
}

function getSpellBitIndex(spellId: number, bitOffset: number): number | null {
  const bitIdx = spellId + bitOffset;
  return bitIdx >= 0 && bitIdx < 64 ? bitIdx : null;
}

function isSpellMemorized(memSpells: bigint, spellId: number, bitOffset: number): boolean {
  const bitIdx = getSpellBitIndex(spellId, bitOffset);
  if (bitIdx === null) return false;
  return (BigInt.asUintN(64, memSpells) & (1n << BigInt(bitIdx))) !== 0n;
}

function isSpellSubclassBitSet(subclassMask: number, compositeSubclassId: number): boolean {
  if (compositeSubclassId < 0 || compositeSubclassId > 31) return false;
  return ((subclassMask >>> compositeSubclassId) & 1) !== 0;
}

function isSpellValidForSubclass(spell: SpellEntry, compositeSubclassId: number): boolean {
  if (spell.bookId === -1) return false;
  return isSpellSubclassBitSet(spell.subclassMask, compositeSubclassId);
}

interface SpellElementMeta {
  readonly label: string;
  readonly badgeClass: string;
}

const SPELL_ELEMENT_META: Readonly<Record<number, SpellElementMeta>> = {
  0: {
    label: 'Physical',
    badgeClass: 'border-slate-400/35 bg-slate-500/12 text-slate-300',
  },
  1: {
    label: 'Fire',
    badgeClass: 'border-orange-500/45 bg-orange-600/15 text-orange-300',
  },
  2: {
    label: 'Lightning',
    badgeClass: 'border-sky-400/45 bg-sky-500/15 text-sky-300',
  },
  3: {
    label: 'Arcane',
    badgeClass: 'border-rarity-gem/45 bg-rarity-gem/12 text-rarity-gem',
  },
  4: {
    label: 'Acid',
    badgeClass: 'border-lime-400/45 bg-lime-500/14 text-lime-300',
  },
  5: {
    label: 'Holy',
    badgeClass: 'border-rarity-rare/50 bg-rarity-rare/14 text-rarity-rare',
  },
  6: {
    label: 'Cold',
    badgeClass: 'border-cyan-400/45 bg-cyan-500/15 text-cyan-300',
  },
};

function getSpellElementMeta(element: number | undefined): SpellElementMeta | null {
  if (element === undefined || element < 0) return null;
  return SPELL_ELEMENT_META[element] ?? null;
}

function matchesSearchTokens(haystack: string, query: string): boolean {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return true;
  const lower = haystack.toLowerCase();
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  return tokens.every((tok) => lower.includes(tok));
}

export function BuildsPanel({
  hero,
  catalogs,
  report,
  onHeroChange,
}: BuildsPanelProps) {
  const [activeSubTab, setActiveSubTab] = useState<BuildSubTabId>('spells');

  // Spells sub-tab state
  const [mySubclassOnly, setMySubclassOnly] = useState<boolean>(true);
  const [spellSearch, setSpellSearch] = useState<string>('');

  // Synergies sub-tab state
  const [synergySearch, setSynergySearch] = useState<string>('');

  // GC Traits sub-tab state
  const [gcSearch, setGcSearch] = useState<string>('');
  const [gcActiveOnly, setGcActiveOnly] = useState<boolean>(false);
  const [gcMaskInput, setGcMaskInput] = useState<string>(() => formatHexU64(hero.gcTraitsMask));
  const [gcMaskInvalid, setGcMaskInvalid] = useState<boolean>(false);
  const gcMaskFocusedRef = useRef<boolean>(false);

  // Perks sub-tab state
  const [perkSearch, setPerkSearch] = useState<string>('');
  const [perkActiveOnly, setPerkActiveOnly] = useState<boolean>(false);
  const [perkCategory, setPerkCategory] = useState<string>('all');
  const [perkPage, setPerkPage] = useState<number>(0);

  useEffect(() => {
    if (gcMaskFocusedRef.current) return;
    setGcMaskInput(formatHexU64(hero.gcTraitsMask));
    setGcMaskInvalid(false);
  }, [hero.gcTraitsMask]);

  // Reset perk pagination whenever any perk filter changes
  useEffect(() => {
    setPerkPage(0);
  }, [perkSearch, perkActiveOnly, perkCategory]);

  const mutateHero = (updater: (draft: HeroData) => void) => {
    const next = cloneHero(hero);
    updater(next);
    onHeroChange(next);
  };

  // Hero & Subclass metadata
  const compositeSubclassId = getCompositeSubclassId(
    hero.pClass,
    hero.pSubClass1,
    hero.pSubClass2,
  );
  const subclassName =
    catalogs?.subclassById.get(compositeSubclassId)?.name ??
    report.statCaps.subclassName ??
    getSubclassTriple(compositeSubclassId).name;

  const errorWarnings = useMemo(
    () => report.warnings.filter((w) => w.severity === 'error'),
    [report.warnings],
  );
  const warningCount = useMemo(
    () => report.warnings.filter((w) => w.severity === 'warning').length,
    [report.warnings],
  );
  const errorCount = errorWarnings.length;
  const statSumOverCap = report.statCaps.curSum > report.statCaps.maxSum;

  // Spell calculations
  const allSpells = catalogs?.classData.spells ?? [];
  const bitOffset = catalogs?.builds?.memSpellBitOffset ?? -1;

  const spellStats = useMemo(() => {
    let validCount = 0;
    let memorizedCount = 0;
    let validMemorizedCount = 0;
    let invalidLearnedCount = 0;
    let overCapCount = 0;

    for (const sp of allSpells) {
      const valid = isSpellValidForSubclass(sp, compositeSubclassId);
      const memorized = isSpellMemorized(hero.memSpells, sp.id, bitOffset);
      const lvl = hero.spellLevels[sp.id] ?? 0;

      if (valid) {
        validCount += 1;
        if (memorized) {
          validMemorizedCount += 1;
        }
      } else if (memorized || lvl > 0) {
        invalidLearnedCount += 1;
      }

      if (memorized) {
        memorizedCount += 1;
      }
      if (lvl > report.maxSpellLevel) {
        overCapCount += 1;
      }
    }

    return {
      validCount,
      memorizedCount,
      validMemorizedCount,
      invalidLearnedCount,
      overCapCount,
    };
  }, [allSpells, compositeSubclassId, hero.memSpells, hero.spellLevels, bitOffset, report.maxSpellLevel]);

  const filteredSpells = useMemo(() => {
    return allSpells.filter((sp) => {
      if (mySubclassOnly && !isSpellValidForSubclass(sp, compositeSubclassId)) {
        return false;
      }
      if (spellSearch.trim()) {
        const elementLabel = getSpellElementMeta(sp.element)?.label ?? '';
        const haystack = `${sp.name} #${sp.id} ${sp.id} ${elementLabel}`;
        if (!matchesSearchTokens(haystack, spellSearch)) {
          return false;
        }
      }
      return true;
    });
  }, [allSpells, mySubclassOnly, compositeSubclassId, spellSearch]);

  // Synergies calculations
  const buildsCatalog = catalogs?.builds ?? null;
  const allSynergies = buildsCatalog?.synergies ?? [];
  const activeSynergyCount = hero.synergySlots.filter((id) => id !== 0).length;
  const firstFreeSynergySlot = SYNERGY_SLOT_INDICES.find((idx) => hero.synergySlots[idx] === 0);

  const filteredSynergies = useMemo(() => {
    if (!synergySearch.trim()) return allSynergies;
    return allSynergies.filter((syn) => {
      const haystack = `${syn.name} ${syn.description} ${syn.statNote ?? ''} #${syn.id} ${syn.id} ${formatHexByte(syn.id)}`;
      return matchesSearchTokens(haystack, synergySearch);
    });
  }, [allSynergies, synergySearch]);

  // GC Traits calculations
  const allGcTraits = buildsCatalog?.gcTraits ?? [];
  const gcMaskU64 = BigInt.asUintN(64, hero.gcTraitsMask);
  const activeTraitCount = useMemo(() => popcount64(gcMaskU64), [gcMaskU64]);

  const unlistedActiveGcBits = useMemo(() => {
    const activeBits = getActiveBitIndices64(gcMaskU64);
    if (!buildsCatalog) return activeBits;
    const known = catalogs?.gcTraitByBit;
    if (!known) return activeBits;
    return activeBits.filter((bit) => !known.has(bit));
  }, [gcMaskU64, buildsCatalog, catalogs]);

  const filteredGcTraits = useMemo(() => {
    return allGcTraits.filter((trait) => {
      if (trait.bit < 0 || trait.bit >= 64) return false;
      const isActive = (gcMaskU64 & (1n << BigInt(trait.bit))) !== 0n;
      if (gcActiveOnly && !isActive) return false;
      if (gcSearch.trim()) {
        const haystack = `${trait.name} ${trait.description} ${trait.statNote ?? ''} ${trait.maskHex} bit ${trait.bit}`;
        if (!matchesSearchTokens(haystack, gcSearch)) return false;
      }
      return true;
    });
  }, [allGcTraits, gcMaskU64, gcActiveOnly, gcSearch]);

  // Perks calculations
  const allPerks = buildsCatalog?.perks ?? [];

  const perkSummary = useMemo(() => {
    let activePerkCount = 0;
    let totalPerkRanks = 0;
    const rawActiveIndices: Array<{ id: number; rank: number }> = [];

    for (let i = 0; i < Math.min(PERK_COUNT, hero.perks.length); i++) {
      const rank = hero.perks[i] ?? 0;
      if (rank > 0) {
        activePerkCount += 1;
        totalPerkRanks += rank;
        rawActiveIndices.push({ id: i, rank });
      }
    }
    return { activePerkCount, totalPerkRanks, rawActiveIndices };
  }, [hero.perks]);

  const perkCategories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const perk of allPerks) {
      const cat = perk.category?.trim();
      if (cat) {
        counts.set(cat, (counts.get(cat) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([name, count]) => ({ name, count }));
  }, [allPerks]);

  // Reset category filter if selected category no longer exists in catalog
  useEffect(() => {
    if (
      perkCategory !== 'all' &&
      !perkCategories.some((c) => c.name === perkCategory)
    ) {
      setPerkCategory('all');
    }
  }, [perkCategory, perkCategories]);

  const filteredPerks = useMemo(() => {
    return allPerks.filter((perk) => {
      const rank = perk.id >= 0 && perk.id < hero.perks.length ? (hero.perks[perk.id] ?? 0) : 0;
      if (perkActiveOnly && rank <= 0) return false;
      if (perkCategory !== 'all' && (perk.category?.trim() ?? '') !== perkCategory) {
        return false;
      }
      if (perkSearch.trim()) {
        const haystack = `${perk.name} ${perk.description} ${perk.category ?? ''} #${perk.id} ${perk.id} ${formatHexId(perk.id)}`;
        if (!matchesSearchTokens(haystack, perkSearch)) return false;
      }
      return true;
    });
  }, [allPerks, hero.perks, perkActiveOnly, perkCategory, perkSearch]);

  const totalPerkPages = Math.max(1, Math.ceil(filteredPerks.length / PERKS_PAGE_SIZE));
  const safePerkPage = Math.min(perkPage, totalPerkPages - 1);
  const pagedPerks = useMemo(() => {
    const start = safePerkPage * PERKS_PAGE_SIZE;
    return filteredPerks.slice(start, start + PERKS_PAGE_SIZE);
  }, [filteredPerks, safePerkPage]);

  // ---- Spell Handlers ----
  const handleToggleSpellMemorized = (spell: SpellEntry, checked: boolean) => {
    const bitIdx = getSpellBitIndex(spell.id, bitOffset);
    mutateHero((d) => {
      if (checked) {
        if (bitIdx !== null) {
          d.memSpells = BigInt.asUintN(64, d.memSpells | (1n << BigInt(bitIdx)));
        }
        if (spell.id >= 0 && spell.id < d.spellLevels.length) {
          d.spellLevels[spell.id] = Math.max(1, d.spellLevels[spell.id] ?? 0);
        }
      } else {
        if (bitIdx !== null) {
          d.memSpells = BigInt.asUintN(64, d.memSpells & ~(1n << BigInt(bitIdx)));
        }
        if (spell.id >= 0 && spell.id < d.spellLevels.length) {
          d.spellLevels[spell.id] = 0;
        }
      }
    });
  };

  const handleSetSpellLevel = (spell: SpellEntry, nextRawLevel: number) => {
    const nextLevel = clampNum(nextRawLevel, 0, MAX_SPELL_INPUT);
    const bitIdx = getSpellBitIndex(spell.id, bitOffset);
    mutateHero((d) => {
      if (spell.id >= 0 && spell.id < d.spellLevels.length) {
        d.spellLevels[spell.id] = nextLevel;
      }
      if (bitIdx !== null) {
        if (nextLevel > 0) {
          d.memSpells = BigInt.asUintN(64, d.memSpells | (1n << BigInt(bitIdx)));
        } else {
          d.memSpells = BigInt.asUintN(64, d.memSpells & ~(1n << BigInt(bitIdx)));
        }
      }
    });
  };

  const handleLearnAllValidSpells = () => {
    mutateHero((d) => {
      for (const sp of allSpells) {
        if (!isSpellValidForSubclass(sp, compositeSubclassId)) continue;
        const bitIdx = getSpellBitIndex(sp.id, bitOffset);
        if (bitIdx !== null) {
          d.memSpells = BigInt.asUintN(64, d.memSpells | (1n << BigInt(bitIdx)));
        }
        if (sp.id >= 0 && sp.id < d.spellLevels.length) {
          d.spellLevels[sp.id] = Math.max(1, d.spellLevels[sp.id] ?? 0);
        }
      }
    });
  };

  const handleMaxAllLearnedToSafeCap = () => {
    const safeCap = clampNum(report.maxSpellLevel, 1, MAX_SPELL_INPUT);
    mutateHero((d) => {
      for (const sp of allSpells) {
        if (!isSpellValidForSubclass(sp, compositeSubclassId)) continue;
        if (!isSpellMemorized(d.memSpells, sp.id, bitOffset)) continue;
        if (sp.id >= 0 && sp.id < d.spellLevels.length) {
          d.spellLevels[sp.id] = safeCap;
        }
      }
    });
  };

  const handleCleanInvalidSpells = () => {
    mutateHero((d) => {
      for (const sp of allSpells) {
        if (isSpellValidForSubclass(sp, compositeSubclassId)) continue;
        const bitIdx = getSpellBitIndex(sp.id, bitOffset);
        if (bitIdx !== null) {
          d.memSpells = BigInt.asUintN(64, d.memSpells & ~(1n << BigInt(bitIdx)));
        }
        if (sp.id >= 0 && sp.id < d.spellLevels.length) {
          d.spellLevels[sp.id] = 0;
        }
      }
    });
  };

  // ---- Synergy Handlers ----
  const handleSetSynergySlot = (slotIdx: SynergySlotIndex, nextId: number) => {
    const clamped = clampNum(nextId, 0, 255);
    mutateHero((d) => {
      d.synergySlots[slotIdx] = clamped;
    });
  };

  const handleAssignSynergyToFreeSlot = (syn: SynergyEntry) => {
    if (firstFreeSynergySlot === undefined) return;
    handleSetSynergySlot(firstFreeSynergySlot, syn.id);
  };

  const handleClearAllSynergies = () => {
    mutateHero((d) => {
      d.synergySlots = [0, 0, 0, 0];
    });
  };

  // ---- GC Trait Handlers ----
  const handleToggleGcBit = (bit: number) => {
    if (bit < 0 || bit >= 64) return;
    mutateHero((d) => {
      d.gcTraitsMask = BigInt.asUintN(64, d.gcTraitsMask ^ (1n << BigInt(bit)));
    });
  };

  const handleClearAllGcTraits = () => {
    mutateHero((d) => {
      d.gcTraitsMask = 0n;
    });
  };

  const handleGcMaskInputChange = (raw: string) => {
    setGcMaskInput(raw);
    const cleaned = raw.trim().replace(/^0x/i, '').replace(/[\s_]/g, '');
    if (cleaned === '') {
      setGcMaskInvalid(false);
      return;
    }
    if (/^[0-9a-fA-F]{1,16}$/.test(cleaned)) {
      const parsed = BigInt(`0x${cleaned}`);
      if (parsed <= U64_MAX) {
        setGcMaskInvalid(false);
        mutateHero((d) => {
          d.gcTraitsMask = BigInt.asUintN(64, parsed);
        });
        return;
      }
    }
    setGcMaskInvalid(true);
  };

  const handleGcMaskInputFocus = () => {
    gcMaskFocusedRef.current = true;
  };

  const handleGcMaskInputBlur = () => {
    gcMaskFocusedRef.current = false;
    const cleaned = gcMaskInput.trim().replace(/^0x/i, '').replace(/[\s_]/g, '');
    if (cleaned === '') {
      mutateHero((d) => {
        d.gcTraitsMask = 0n;
      });
      setGcMaskInput(formatHexU64(0n));
      setGcMaskInvalid(false);
    } else if (/^[0-9a-fA-F]{1,16}$/.test(cleaned)) {
      const parsed = BigInt.asUintN(64, BigInt(`0x${cleaned}`));
      setGcMaskInput(formatHexU64(parsed));
      setGcMaskInvalid(false);
    } else {
      setGcMaskInput(formatHexU64(hero.gcTraitsMask));
      setGcMaskInvalid(false);
    }
  };

  // ---- Perk Handlers ----
  const handleSetPerkRank = (perkId: number, nextRank: number, maxRank = MAX_PERK_INT8) => {
    if (perkId < 0 || perkId >= PERK_COUNT) return;
    const cap = clampNum(maxRank, 1, MAX_PERK_INT8);
    const clamped = clampNum(nextRank, 0, cap);
    mutateHero((d) => {
      while (d.perks.length < PERK_COUNT) {
        d.perks.push(0);
      }
      d.perks[perkId] = clamped;
    });
  };

  const handleResetAllPerks = () => {
    mutateHero((d) => {
      d.perks = new Array<number>(PERK_COUNT).fill(0);
    });
  };

  const subTabs: ReadonlyArray<{
    readonly id: BuildSubTabId;
    readonly label: string;
    readonly badge: string;
    readonly Icon: typeof BookOpen;
    readonly accent: string;
    readonly alert?: boolean;
  }> = [
    {
      id: 'spells',
      label: 'Spells',
      badge: `${spellStats.memorizedCount} / ${spellStats.validCount}`,
      Icon: BookOpen,
      accent: 'text-mana-bright',
      alert: spellStats.invalidLearnedCount > 0 || spellStats.overCapCount > 0,
    },
    {
      id: 'synergies',
      label: 'Synergies',
      badge: `${activeSynergyCount} / 4`,
      Icon: Layers,
      accent: 'text-gold-bright',
    },
    {
      id: 'gcTraits',
      label: 'GC Traits',
      badge: `${activeTraitCount}`,
      Icon: Zap,
      accent: 'text-rarity-gem',
    },
    {
      id: 'perks',
      label: 'Perks',
      badge: `${perkSummary.activePerkCount}`,
      Icon: Award,
      accent: 'text-rarity-set',
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      {/* 1. Top Live Sanitizer & Build Summary Bar */}
      <StonePanel
        title="Spells, Synergies, Perks & GC Traits"
        subtitle="Live TH4 v0.872 build editor synced with CheckPlrStats & ValidateSpellClassMasks"
        headerRight={
          <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
            <span
              className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 font-semibold ${
                report.safe
                  ? 'border-rarity-set/45 bg-rarity-set/12 text-rarity-set'
                  : 'border-crimson-bright/65 bg-crimson/25 text-crimson-bright'
              }`}
              title={
                report.safe
                  ? 'All CheckStatsSanitizer, CheckPlrStats, and ValidateSpellClassMasks checks pass'
                  : errorWarnings.map((w) => w.message).join('\n')
              }
            >
              {report.safe ? (
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {errorCount} ERR
            </span>
            {warningCount > 0 && (
              <span className="rounded border border-rarity-rare/50 bg-rarity-rare/12 px-2 py-1 text-rarity-rare">
                {warningCount} WARN
              </span>
            )}
          </div>
        }
      >
        <div className="flex flex-col gap-4">
          {/* Live Build Telemetry Strip */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="stone-inset relative overflow-hidden rounded-md border-t-2 border-t-gold/70 px-3.5 py-2.5">
              <span className="block font-mono text-[10px] tracking-wider text-rune uppercase">
                Active Subclass
              </span>
              <div className="mt-0.5 flex items-baseline justify-between gap-2">
                <span className="font-display truncate text-sm font-bold text-gold-bright">
                  {subclassName}
                </span>
                <span className="shrink-0 font-mono text-[11px] text-ash">
                  #{compositeSubclassId}
                </span>
              </div>
            </div>

            <div
              className={`stone-inset relative overflow-hidden rounded-md border-t-2 px-3.5 py-2.5 ${
                statSumOverCap
                  ? 'border-crimson-bright/65 border-t-crimson-bright'
                  : 'border-t-parchment/45'
              }`}
            >
              <span className="block font-mono text-[10px] tracking-wider text-rune uppercase">
                Max Stat Sum
              </span>
              <div className="mt-0.5 flex items-baseline justify-between gap-2">
                <span
                  className={`font-mono text-sm font-bold ${
                    statSumOverCap ? 'text-crimson-bright' : 'text-parchment'
                  }`}
                >
                  {report.statCaps.curSum} / {report.statCaps.maxSum}
                </span>
                <span className="font-mono text-[10px] text-ash">
                  {statSumOverCap
                    ? `+${report.statCaps.curSum - report.statCaps.maxSum} over`
                    : `${report.statCaps.maxSum - report.statCaps.curSum} free`}
                </span>
              </div>
            </div>

            <div className="stone-inset relative overflow-hidden rounded-md border-t-2 border-t-mana-bright/70 px-3.5 py-2.5">
              <span className="block font-mono text-[10px] tracking-wider text-rune uppercase">
                Max Safe Spell Lv
              </span>
              <div className="mt-0.5 flex items-baseline justify-between gap-2">
                <span className="font-mono text-sm font-bold text-mana-bright">
                  Lv. {report.maxSpellLevel}
                </span>
                <span className="font-mono text-[10px] text-ash">
                  Hero Lv. {hero.level}
                </span>
              </div>
            </div>

            <div
              className={`stone-inset relative overflow-hidden rounded-md border-t-2 px-3.5 py-2.5 ${
                !report.safe
                  ? 'border-crimson-bright/65 border-t-crimson-bright bg-crimson/10'
                  : 'border-t-rarity-set/75'
              }`}
            >
              <span className="block font-mono text-[10px] tracking-wider text-rune uppercase">
                Sanitizer Guard
              </span>
              <div className="mt-0.5 flex items-center gap-1.5">
                {report.safe ? (
                  <>
                    <ShieldCheck className="h-4 w-4 shrink-0 text-rarity-set" aria-hidden="true" />
                    <span className="font-display text-xs font-bold text-rarity-set uppercase">
                      Sanitizer Safe
                    </span>
                  </>
                ) : (
                  <>
                    <AlertTriangle
                      className="h-4 w-4 shrink-0 text-crimson-bright"
                      aria-hidden="true"
                    />
                    <span className="font-display text-xs font-bold text-crimson-bright uppercase">
                      {errorCount} Violation{errorCount === 1 ? '' : 's'}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Compact Sanitizer Error Preview (only when errors exist) */}
          {errorCount > 0 && (
            <div className="rounded-md border border-crimson-bright/55 bg-crimson/14 px-3.5 py-2.5 text-xs text-parchment">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-display text-[11px] font-bold tracking-wider text-crimson-bright uppercase">
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                  Active Sanitizer Violations ({errorCount})
                </span>
                {spellStats.invalidLearnedCount > 0 && (
                  <button
                    type="button"
                    onClick={handleCleanInvalidSpells}
                    className="btn-crimson rounded px-2.5 py-1 text-[10px] uppercase"
                  >
                    <Eraser className="h-3 w-3" aria-hidden="true" />
                    Clean {spellStats.invalidLearnedCount} Invalid Spell
                    {spellStats.invalidLearnedCount === 1 ? '' : 's'}
                  </button>
                )}
              </div>
              <ul className="mt-1.5 flex flex-col gap-1 text-[11px] text-parchment/90">
                {errorWarnings.slice(0, 4).map((w, idx) => (
                  <li key={`${w.code}-${w.field}-${idx}`} className="flex items-start gap-1.5">
                    <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-crimson-bright" />
                    <span>{w.message}</span>
                  </li>
                ))}
                {errorWarnings.length > 4 && (
                  <li className="font-mono text-[10px] text-ash">
                    …and {errorWarnings.length - 4} more violation(s) (see Hero &amp; Stats Guard)
                  </li>
                )}
              </ul>
            </div>
          )}

          {/* 4 Sub-Tabs with Live Counts */}
          <div
            role="tablist"
            aria-label="Build editor sections"
            className="flex flex-wrap gap-1.5 border-t border-gold-dim/30 pt-3"
          >
            {subTabs.map(({ id, label, badge, Icon, accent, alert }) => {
              const isActive = activeSubTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveSubTab(id)}
                  className={`inline-flex cursor-pointer items-center gap-2 rounded border px-3.5 py-2 font-display text-xs font-semibold tracking-wider uppercase transition-all ${
                    isActive
                      ? 'border-gold bg-gradient-to-b from-gold/16 to-stone-elevated text-gold-bright shadow-[var(--shadow-gold-glow)]'
                      : 'border-gold-dim/30 bg-stone/70 text-ash hover:border-gold-dim/75 hover:bg-stone-hover hover:text-parchment'
                  }`}
                >
                  <Icon className={`h-3.5 w-3.5 ${accent}`} aria-hidden="true" />
                  <span>{label}</span>
                  <span className="rounded bg-obsidian/90 px-1.5 py-0.5 font-mono text-[10px] text-parchment">
                    {badge}
                  </span>
                  {alert && (
                    <span
                      className="h-2 w-2 rounded-full bg-crimson-bright"
                      title="Has spell sanitizer warning"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </StonePanel>

      {/* 2. SPELLS SUB-TAB */}
      {activeSubTab === 'spells' && (
        <StonePanel
          title="Spellbook & Memorized Spells"
          subtitle={`Spell levels (spellLevels[128]) & 64-bit memSpells bitmask (bit = id ${bitOffset >= 0 ? `+ ${bitOffset}` : `- ${Math.abs(bitOffset)}`})`}
          headerRight={
            <span className="rounded border border-gold-dim/40 bg-stone-recessed px-2.5 py-1 font-mono text-[11px] text-ash">
              Safe Cap: <strong className="text-mana-bright">Lv. {report.maxSpellLevel}</strong>
            </span>
          }
        >
          {allSpells.length === 0 ? (
            <div className="stone-inset flex items-start gap-2.5 rounded-md p-4 text-xs text-ash">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden="true" />
              <p>
                Spell catalog (<code className="font-mono text-parchment">classes.json</code>) is
                not loaded. Load game catalogs to edit spells with subclass mask validation.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {/* Quick Actions Bar */}
              <div className="stone-card flex flex-wrap items-center justify-between gap-2.5 rounded-md p-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleLearnAllValidSpells}
                    className="btn-gold rounded px-3 py-1.5 text-[11px] uppercase"
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    Learn All Valid Class Spells
                  </button>
                  <button
                    type="button"
                    onClick={handleMaxAllLearnedToSafeCap}
                    disabled={spellStats.validMemorizedCount === 0}
                    className="btn-stone rounded px-3 py-1.5 text-[11px] uppercase"
                  >
                    <Wand2 className="h-3.5 w-3.5 text-mana-bright" aria-hidden="true" />
                    Max All Learned to Safe Cap (Lv. {report.maxSpellLevel})
                  </button>
                  <button
                    type="button"
                    onClick={handleCleanInvalidSpells}
                    disabled={spellStats.invalidLearnedCount === 0}
                    className={`${
                      spellStats.invalidLearnedCount > 0 ? 'btn-crimson' : 'btn-stone'
                    } rounded px-3 py-1.5 text-[11px] uppercase`}
                  >
                    <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
                    Clean Invalid Class Spells
                    {spellStats.invalidLearnedCount > 0 && (
                      <span className="rounded bg-obsidian/65 px-1.5 py-0.5 font-mono text-[10px]">
                        {spellStats.invalidLearnedCount}
                      </span>
                    )}
                  </button>
                </div>

                <span className="font-mono text-[11px] text-ash">
                  Showing <strong className="text-parchment">{filteredSpells.length}</strong> /{' '}
                  {allSpells.length} spells
                </span>
              </div>

              {/* Filter & Search Row */}
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative min-w-[220px] flex-1">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-rune"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={spellSearch}
                    onChange={(e) => setSpellSearch(e.target.value)}
                    placeholder="Search spells by name or #ID..."
                    className="stone-input w-full rounded py-2 pr-8 pl-9 text-xs"
                  />
                  {spellSearch && (
                    <button
                      type="button"
                      onClick={() => setSpellSearch('')}
                      aria-label="Clear spell search"
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 cursor-pointer text-rune hover:text-parchment"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <label className="stone-inset inline-flex cursor-pointer items-center gap-2 rounded px-3 py-2 text-xs text-parchment transition-colors hover:border-gold/60">
                  <input
                    type="checkbox"
                    checked={mySubclassOnly}
                    onChange={(e) => setMySubclassOnly(e.target.checked)}
                    className="h-3.5 w-3.5 cursor-pointer accent-gold"
                  />
                  <span>My Subclass Spells Only</span>
                  <span className="font-mono text-[10px] text-gold-bright">
                    ({spellStats.validCount})
                  </span>
                </label>
              </div>

              {/* Spell Grid */}
              {filteredSpells.length === 0 ? (
                <div className="stone-inset rounded-md py-10 text-center text-xs text-ash">
                  No spells match your filter. Try disabling &ldquo;My Subclass Spells Only&rdquo; or
                  clearing the search box.
                </div>
              ) : (
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {filteredSpells.map((spell) => {
                    const valid = isSpellValidForSubclass(spell, compositeSubclassId);
                    const maskMatch = isSpellSubclassBitSet(
                      spell.subclassMask,
                      compositeSubclassId,
                    );
                    const memorized = isSpellMemorized(hero.memSpells, spell.id, bitOffset);
                    const level = hero.spellLevels[spell.id] ?? 0;
                    const overCap = level > report.maxSpellLevel;
                    const isInvalidActive = !valid && (memorized || level > 0);
                    const isLearned = memorized || level > 0;
                    const elementMeta = getSpellElementMeta(spell.element);

                    const iconFrameClass = isInvalidActive
                      ? 'border-crimson-bright/85 bg-crimson/20 shadow-[0_0_12px_rgba(217,56,58,0.38)]'
                      : overCap
                        ? 'border-rarity-rare/80 bg-stone-recessed shadow-[0_0_10px_rgba(245,208,76,0.25)]'
                        : memorized && valid
                          ? 'border-gold/80 bg-stone-recessed shadow-[0_0_12px_rgba(92,140,255,0.28),inset_0_0_0_1px_rgba(224,189,111,0.32)]'
                          : 'border-gold-dim/35 bg-obsidian group-hover:border-gold-dim/70';

                    const iconSpriteClass = isInvalidActive
                      ? 'h-full w-full opacity-100'
                      : isLearned
                        ? 'h-full w-full opacity-100 transition-transform duration-150 group-hover:scale-[1.03]'
                        : 'h-full w-full opacity-55 grayscale-[45%] transition-all duration-150 group-hover:opacity-90 group-hover:grayscale-0';

                    return (
                      <div
                        key={spell.id}
                        className={`group stone-card flex flex-col justify-between gap-3 rounded-md p-3.5 transition-colors ${
                          isInvalidActive
                            ? 'border-crimson-bright/70 bg-crimson/10'
                            : overCap
                              ? 'border-rarity-rare/70'
                              : memorized
                                ? 'border-gold/55'
                                : ''
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          {/* Carved Dark-Stone Gilded Spell Icon Frame (52×52) */}
                          <div
                            className={`flex h-[52px] w-[52px] shrink-0 items-center justify-center overflow-hidden rounded-[3px] border p-0.5 transition-all ${iconFrameClass}`}
                          >
                            <SpellSprite
                              spellId={spell.id}
                              catalogs={catalogs}
                              compositeSubclassId={compositeSubclassId}
                              variant="blue"
                              alt={spell.name || `Spell #${spell.id}`}
                              className={iconSpriteClass}
                              fallback={
                                <BookOpen className="h-5 w-5 text-rune" aria-hidden="true" />
                              }
                            />
                          </div>

                          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex min-w-0 items-baseline gap-1.5">
                                <span
                                  className={`font-display truncate text-xs font-bold tracking-wide ${
                                    isInvalidActive
                                      ? 'text-crimson-bright'
                                      : memorized
                                        ? 'text-gold-bright'
                                        : 'text-parchment'
                                  }`}
                                  title={spell.name}
                                >
                                  {spell.name || `Spell #${spell.id}`}
                                </span>
                                <span className="shrink-0 font-mono text-[10px] text-rune">
                                  #{spell.id}
                                </span>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                                  valid
                                    ? 'border-rarity-set/45 bg-rarity-set/12 text-rarity-set'
                                    : 'border-crimson-bright/50 bg-crimson/18 text-crimson-bright'
                                }`}
                                title={
                                  valid
                                    ? `Allowed for ${subclassName}`
                                    : spell.bookId === -1
                                      ? 'Unlearnable via spellbook (bookId = -1; cleared by ValidateSpellClassMasks)'
                                      : !maskMatch
                                        ? `Restricted — not in ${subclassName} subclassMask`
                                        : 'Restricted'
                                }
                              >
                                {valid
                                  ? 'Valid'
                                  : spell.bookId === -1
                                    ? 'Restricted · No Book'
                                    : 'Restricted'}
                              </span>

                              {elementMeta && (
                                <span
                                  className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${elementMeta.badgeClass}`}
                                >
                                  {elementMeta.label}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gold-dim/20 pt-2.5">
                          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-parchment">
                            <input
                              type="checkbox"
                              checked={memorized}
                              onChange={(e) => handleToggleSpellMemorized(spell, e.target.checked)}
                              className="h-3.5 w-3.5 cursor-pointer accent-gold"
                            />
                            <span className={memorized ? 'font-medium text-gold-bright' : 'text-ash'}>
                              Memorized
                            </span>
                          </label>

                          <div className="flex items-center gap-1">
                            {overCap && (
                              <span
                                className="mr-1 inline-flex items-center gap-0.5 rounded border border-crimson-bright/55 bg-crimson/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-crimson-bright"
                                title={`Exceeds level-gated safe spell cap (${report.maxSpellLevel})`}
                              >
                                <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
                                &gt;{report.maxSpellLevel}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => handleSetSpellLevel(spell, level - 1)}
                              disabled={level <= 0}
                              aria-label={`Decrease ${spell.name} level`}
                              className="btn-stone flex h-7 w-7 items-center justify-center rounded p-0"
                            >
                              <Minus className="h-3 w-3" aria-hidden="true" />
                            </button>
                            <input
                              type="number"
                              min={0}
                              max={MAX_SPELL_INPUT}
                              aria-label={`${spell.name} level`}
                              value={level}
                              onChange={(e) => {
                                const parsed = parseSafeInt(e.target.value, level);
                                handleSetSpellLevel(spell, parsed);
                              }}
                              className={`stone-input h-7 w-14 rounded px-1.5 text-center font-mono text-xs font-semibold ${
                                overCap
                                  ? 'border-crimson-bright text-crimson-bright'
                                  : level > 0
                                    ? 'text-gold-bright'
                                    : 'text-ash'
                              }`}
                            />
                            <button
                              type="button"
                              onClick={() => handleSetSpellLevel(spell, level + 1)}
                              disabled={level >= MAX_SPELL_INPUT}
                              aria-label={`Increase ${spell.name} level`}
                              className="btn-stone flex h-7 w-7 items-center justify-center rounded p-0"
                            >
                              <Plus className="h-3 w-3" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </StonePanel>
      )}

      {/* 3. SYNERGIES SUB-TAB */}
      {activeSubTab === 'synergies' && (
        <div className="flex flex-col gap-5">
          <StonePanel
            title="Active Synergy Slots (4 Slots)"
            subtitle="Equipped hero.synergySlots[0..3] — stat cap overrides update CheckPlrStats live"
            headerRight={
              <button
                type="button"
                onClick={handleClearAllSynergies}
                disabled={activeSynergyCount === 0}
                className="btn-stone rounded px-3 py-1.5 text-[11px] uppercase"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Clear All Slots
              </button>
            }
          >
            <div className="grid gap-4 md:grid-cols-2">
              {SYNERGY_SLOT_INDICES.map((slotIdx) => {
                const slotValue = hero.synergySlots[slotIdx] ?? 0;
                const selectedSyn =
                  slotValue !== 0 ? (catalogs?.synergyById.get(slotValue) ?? null) : null;
                const isUnlisted = slotValue !== 0 && !selectedSyn;

                return (
                  <div
                    key={slotIdx}
                    className={`stone-card flex flex-col gap-3 rounded-md p-4 ${
                      slotValue !== 0 ? 'border-gold/60' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-display text-xs font-bold tracking-wider text-gold-bright uppercase">
                          Synergy Slot {slotIdx + 1}
                        </span>
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                            slotValue !== 0
                              ? 'border-gold-dim/55 bg-obsidian/80 text-gold-bright'
                              : 'border-gold-dim/25 bg-stone-recessed text-rune'
                          }`}
                        >
                          {slotValue !== 0
                            ? `#${slotValue} (${formatHexByte(slotValue)})`
                            : 'Empty'}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleSetSynergySlot(slotIdx, 0)}
                        disabled={slotValue === 0}
                        className="btn-stone rounded px-2.5 py-1 text-[10px] uppercase"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                        Clear
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <select
                        aria-label={`Synergy Slot ${slotIdx + 1}`}
                        value={slotValue}
                        onChange={(e) => handleSetSynergySlot(slotIdx, Number(e.target.value))}
                        className="stone-input min-w-0 flex-1 rounded px-3 py-2 text-xs"
                      >
                        <option value={0} className="bg-stone text-parchment">
                          0 — None
                        </option>
                        {isUnlisted && (
                          <option value={slotValue} className="bg-stone text-rarity-rare">
                            #{slotValue} ({formatHexByte(slotValue)}) — Unlisted Synergy ID
                          </option>
                        )}
                        {allSynergies.map((syn) => (
                          <option
                            key={syn.id}
                            value={syn.id}
                            className="bg-stone text-parchment"
                          >
                            #{syn.id} ({formatHexByte(syn.id)}) — {syn.name}
                          </option>
                        ))}
                      </select>

                      {!buildsCatalog && (
                        <input
                          type="number"
                          min={0}
                          max={255}
                          aria-label={`Raw Synergy Slot ${slotIdx + 1} ID`}
                          value={slotValue}
                          onChange={(e) => {
                            const val = parseSafeInt(e.target.value, slotValue);
                            handleSetSynergySlot(slotIdx, val);
                          }}
                          className="stone-input w-20 rounded px-2 py-2 text-center font-mono text-xs"
                          title="Raw u8 Synergy ID (0..255)"
                        />
                      )}
                    </div>

                    {selectedSyn ? (
                      <div className="stone-inset flex flex-col gap-2 rounded p-3">
                        <p className="text-xs leading-relaxed text-parchment/90">
                          {selectedSyn.description || 'No description available.'}
                        </p>
                        {(selectedSyn.statNote || selectedSyn.classId !== undefined) && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {selectedSyn.statNote && (
                              <span className="inline-flex items-center gap-1 rounded border border-gold/45 bg-gold/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-gold-bright">
                                <Sparkles className="h-3 w-3" aria-hidden="true" />
                                {selectedSyn.statNote}
                              </span>
                            )}
                            {selectedSyn.classId !== undefined && (
                              <span className="rounded border border-gold-dim/35 bg-obsidian/80 px-2 py-0.5 font-mono text-[10px] text-ash">
                                {CLASS_NAMES[selectedSyn.classId] ?? `Class #${selectedSyn.classId}`}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    ) : isUnlisted ? (
                      <div className="stone-inset flex items-start gap-2 rounded p-3 text-xs text-rarity-rare">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          Unlisted Synergy ID #{slotValue} ({formatHexByte(slotValue)}). Preserved
                          bit-exact on export unless cleared or changed.
                        </span>
                      </div>
                    ) : (
                      <div className="stone-inset rounded p-3 text-xs italic text-rune">
                        Empty synergy slot — choose from the dropdown or click &ldquo;Assign to Free
                        Slot&rdquo; in the catalog below.
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </StonePanel>

          {/* Browsable Synergy Reference Catalog */}
          <StonePanel
            title="Synergy Reference Catalog"
            subtitle="Search all TH4 synergies and equip into an open slot in 1 click"
            headerRight={
              <span className="font-mono text-[11px] text-ash">
                {buildsCatalog
                  ? `${filteredSynergies.length} / ${allSynergies.length} synergies`
                  : 'Catalog unavailable'}
              </span>
            }
          >
            {!buildsCatalog ? (
              <div className="stone-inset flex items-start gap-2.5 rounded-md p-4 text-xs text-ash">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden="true" />
                <p>
                  The Synergy catalog (<code className="font-mono text-parchment">builds.json</code>
                  ) is not loaded yet. You can still inspect, clear, or edit raw numeric IDs
                  (0–255) directly in the 4 Synergy Slots above.
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-3.5">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-rune"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={synergySearch}
                    onChange={(e) => setSynergySearch(e.target.value)}
                    placeholder="Search synergies by name, description, stat note, #ID, or hex (e.g. 0x53)..."
                    className="stone-input w-full rounded py-2 pr-8 pl-9 text-xs"
                  />
                  {synergySearch && (
                    <button
                      type="button"
                      onClick={() => setSynergySearch('')}
                      aria-label="Clear synergy search"
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 cursor-pointer text-rune hover:text-parchment"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {filteredSynergies.length === 0 ? (
                  <div className="stone-inset rounded-md py-8 text-center text-xs text-ash">
                    No synergies match &ldquo;{synergySearch}&rdquo;.
                  </div>
                ) : (
                  <div className="grid max-h-[540px] gap-3 overflow-y-auto pr-1 md:grid-cols-2">
                    {filteredSynergies.map((syn) => {
                      const equippedSlotIdx = SYNERGY_SLOT_INDICES.find(
                        (idx) => hero.synergySlots[idx] === syn.id,
                      );
                      const isEquipped = equippedSlotIdx !== undefined;

                      return (
                        <div
                          key={syn.id}
                          className={`stone-card flex flex-col justify-between gap-2.5 rounded-md p-3.5 ${
                            isEquipped ? 'border-rarity-set/55 bg-rarity-set/6' : ''
                          }`}
                        >
                          <div className="flex flex-col gap-1.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <span
                                  className={`font-display text-xs font-bold tracking-wide ${
                                    isEquipped ? 'text-rarity-set' : 'text-gold-bright'
                                  }`}
                                >
                                  {syn.name}
                                </span>
                                <span className="ml-2 font-mono text-[10px] text-rune">
                                  #{syn.id} · {formatHexByte(syn.id)}
                                </span>
                              </div>
                            </div>

                            {syn.description && (
                              <p className="text-xs leading-relaxed text-ash">{syn.description}</p>
                            )}

                            {(syn.statNote || syn.classId !== undefined) && (
                              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                {syn.statNote && (
                                  <span className="inline-flex items-center gap-1 rounded border border-gold/40 bg-gold/10 px-2 py-0.5 font-mono text-[10px] text-gold-bright">
                                    {syn.statNote}
                                  </span>
                                )}
                                {syn.classId !== undefined && (
                                  <span className="rounded border border-gold-dim/35 bg-obsidian/80 px-1.5 py-0.5 font-mono text-[10px] text-ash">
                                    {CLASS_NAMES[syn.classId] ?? `Class #${syn.classId}`}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center justify-end gap-2 border-t border-gold-dim/20 pt-2">
                            {isEquipped ? (
                              <>
                                <span className="inline-flex items-center gap-1 rounded border border-rarity-set/45 bg-rarity-set/12 px-2 py-1 font-mono text-[10px] font-semibold text-rarity-set">
                                  <Check className="h-3 w-3" aria-hidden="true" />
                                  Equipped · Slot {equippedSlotIdx + 1}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleSetSynergySlot(equippedSlotIdx, 0)}
                                  className="btn-stone rounded px-2 py-1 text-[10px] uppercase"
                                >
                                  Remove
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleAssignSynergyToFreeSlot(syn)}
                                disabled={firstFreeSynergySlot === undefined}
                                title={
                                  firstFreeSynergySlot === undefined
                                    ? 'All 4 Synergy Slots are full — clear a slot first'
                                    : `Equip into Synergy Slot ${firstFreeSynergySlot + 1}`
                                }
                                className="btn-stone rounded px-2.5 py-1 text-[10px] uppercase"
                              >
                                <Plus className="h-3 w-3 text-gold" aria-hidden="true" />
                                {firstFreeSynergySlot === undefined
                                  ? 'All 4 Slots Full'
                                  : 'Assign to Free Slot'}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </StonePanel>
        </div>
      )}

      {/* 4. GC (GAME-CHANGER) TRAITS SUB-TAB */}
      {activeSubTab === 'gcTraits' && (
        <StonePanel
          title="GC (Game-Changer) Traits"
          subtitle="64-bit hero.gcTraitsMask (+0x2DFD) — trait stat overrides recalculate sanitizer caps live"
          headerRight={
            <button
              type="button"
              onClick={handleClearAllGcTraits}
              disabled={gcMaskU64 === 0n}
              className="btn-stone rounded px-3 py-1.5 text-[11px] uppercase"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Clear All Traits
            </button>
          }
        >
          <div className="flex flex-col gap-4">
            {/* Raw 64-bit Hex Mask + Search + Active Only */}
            <div className="stone-card flex flex-wrap items-center justify-between gap-3 rounded-md p-3.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <label
                  htmlFor="gc-traits-raw-hex"
                  className="font-display text-[11px] font-semibold tracking-wider text-gold-bright uppercase"
                >
                  64-Bit Mask
                </label>
                <input
                  id="gc-traits-raw-hex"
                  type="text"
                  value={gcMaskInput}
                  onFocus={handleGcMaskInputFocus}
                  onChange={(e) => handleGcMaskInputChange(e.target.value)}
                  onBlur={handleGcMaskInputBlur}
                  spellCheck={false}
                  className={`stone-input w-48 rounded px-2.5 py-1.5 font-mono text-xs font-semibold ${
                    gcMaskInvalid
                      ? 'border-crimson-bright text-crimson-bright'
                      : 'text-rarity-gem'
                  }`}
                  title="Edit raw 64-bit hex bitmask (e.g. 0x0000000004000100)"
                />
                <span className="rounded border border-rarity-gem/40 bg-rarity-gem/10 px-2 py-0.5 font-mono text-[11px] text-rarity-gem">
                  {activeTraitCount} Active
                </span>
              </div>

              {buildsCatalog && (
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="relative min-w-[200px]">
                    <Search
                      className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-rune"
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      value={gcSearch}
                      onChange={(e) => setGcSearch(e.target.value)}
                      placeholder="Search GC traits or hex..."
                      className="stone-input w-full rounded py-1.5 pr-7 pl-8 text-xs"
                    />
                    {gcSearch && (
                      <button
                        type="button"
                        onClick={() => setGcSearch('')}
                        aria-label="Clear GC trait search"
                        className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer text-rune hover:text-parchment"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>

                  <label className="stone-inset inline-flex cursor-pointer items-center gap-2 rounded px-3 py-1.5 text-xs text-parchment transition-colors hover:border-gold/60">
                    <input
                      type="checkbox"
                      checked={gcActiveOnly}
                      onChange={(e) => setGcActiveOnly(e.target.checked)}
                      className="h-3.5 w-3.5 cursor-pointer accent-gold"
                    />
                    <span>Active Only</span>
                  </label>
                </div>
              )}
            </div>

            {!buildsCatalog ? (
              /* Graceful Fallback when builds.json is null */
              <div className="stone-inset flex flex-col gap-3 rounded-md p-4">
                <div className="flex items-start gap-2.5 text-xs text-ash">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden="true" />
                  <p>
                    The GC Traits catalog (<code className="font-mono text-parchment">builds.json</code>
                    ) is not loaded yet. You can inspect or edit the raw 64-bit hex mask above
                    (e.g. <code className="font-mono text-parchment">0x100</code>,{' '}
                    <code className="font-mono text-parchment">0x4000000</code>,{' '}
                    <code className="font-mono text-parchment">0x8000000</code>) or toggle active
                    bits below.
                  </p>
                </div>

                {unlistedActiveGcBits.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2 border-t border-gold-dim/20 pt-3">
                    <span className="font-mono text-[11px] text-ash">Active Bits:</span>
                    {unlistedActiveGcBits.map((bit) => (
                      <button
                        key={bit}
                        type="button"
                        onClick={() => handleToggleGcBit(bit)}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-rarity-gem/45 bg-rarity-gem/12 px-2 py-1 font-mono text-[11px] text-rarity-gem transition-colors hover:border-crimson-bright hover:bg-crimson/20 hover:text-crimson-bright"
                        title={`Click to clear bit ${bit}`}
                      >
                        Bit {bit} (0x{(1n << BigInt(bit)).toString(16).toUpperCase()})
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="border-t border-gold-dim/20 pt-3 font-mono text-[11px] text-rune">
                    No GC trait bits are currently set (0x0000000000000000).
                  </p>
                )}
              </div>
            ) : (
              <>
                {unlistedActiveGcBits.length > 0 && (
                  <div className="stone-inset flex flex-wrap items-center gap-2 rounded-md px-3.5 py-2.5 text-xs">
                    <span className="font-mono text-[11px] text-rarity-rare">
                      Unlisted active mask bit(s):
                    </span>
                    {unlistedActiveGcBits.map((bit) => (
                      <button
                        key={bit}
                        type="button"
                        onClick={() => handleToggleGcBit(bit)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded border border-rarity-rare/45 bg-rarity-rare/12 px-2 py-0.5 font-mono text-[10px] text-rarity-rare hover:border-crimson-bright hover:text-crimson-bright"
                        title={`Clear unlisted bit ${bit}`}
                      >
                        Bit {bit} (0x{(1n << BigInt(bit)).toString(16).toUpperCase()})
                        <X className="h-2.5 w-2.5" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                )}

                {filteredGcTraits.length === 0 ? (
                  <div className="stone-inset rounded-md py-10 text-center text-xs text-ash">
                    No GC Traits match your current filter.
                  </div>
                ) : (
                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {filteredGcTraits.map((trait: GcTraitEntry) => {
                      const isActive = (gcMaskU64 & (1n << BigInt(trait.bit))) !== 0n;

                      return (
                        <div
                          key={trait.bit}
                          className={`stone-card flex flex-col justify-between gap-3 rounded-md p-3.5 transition-all ${
                            isActive
                              ? 'border-gold/75 shadow-[0_0_16px_rgba(201,162,75,0.14)]'
                              : ''
                          }`}
                        >
                          <div className="flex flex-col gap-1.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <h3
                                  className={`font-display text-xs font-bold tracking-wide ${
                                    isActive ? 'text-gold-bright' : 'text-parchment'
                                  }`}
                                >
                                  {trait.name}
                                </h3>
                                <span
                                  className="mt-1 inline-block rounded border border-gold-dim/35 bg-obsidian/80 px-1.5 py-0.5 font-mono text-[10px] text-rarity-gem"
                                  title={`Bit index ${trait.bit}`}
                                >
                                  {trait.maskHex} · bit {trait.bit}
                                </span>
                              </div>

                              {/* Interactive Gothic Toggle Switch */}
                              <button
                                type="button"
                                role="switch"
                                aria-checked={isActive}
                                aria-label={`Toggle ${trait.name}`}
                                onClick={() => handleToggleGcBit(trait.bit)}
                                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-all ${
                                  isActive
                                    ? 'border-gold-bright bg-gradient-to-r from-gold-dim to-gold shadow-[0_0_10px_rgba(201,162,75,0.35)]'
                                    : 'border-gold-dim/40 bg-stone-recessed hover:border-gold-dim/80'
                                }`}
                              >
                                <span
                                  className={`inline-block h-4 w-4 rounded-full border transition-transform ${
                                    isActive
                                      ? 'translate-x-6 border-parchment/80 bg-[#fff5d6]'
                                      : 'translate-x-0.5 border-gold-dim/50 bg-stone-elevated'
                                  }`}
                                />
                              </button>
                            </div>

                            {trait.description && (
                              <p className="text-xs leading-relaxed text-ash">
                                {trait.description}
                              </p>
                            )}
                          </div>

                          {trait.statNote && (
                            <div className="border-t border-gold-dim/20 pt-2">
                              <span className="inline-flex items-center gap-1 rounded border border-gold/45 bg-gold/10 px-2 py-0.5 font-mono text-[10px] text-gold-bright">
                                <Sparkles className="h-3 w-3" aria-hidden="true" />
                                {trait.statNote}
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        </StonePanel>
      )}

      {/* 5. PERKS SUB-TAB */}
      {activeSubTab === 'perks' && (
        <StonePanel
          title="Perks Array (800 Slots)"
          subtitle="Signed int8 hero.perks[0..799] (+0x2ADD) — paginated at 50 entries per page"
          headerRight={
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded border border-rarity-set/40 bg-rarity-set/10 px-2.5 py-1 font-mono text-[11px] text-rarity-set">
                Active Perks: <strong>{perkSummary.activePerkCount}</strong>
              </span>
              <span className="rounded border border-gold-dim/45 bg-stone-recessed px-2.5 py-1 font-mono text-[11px] text-gold-bright">
                Total Ranks: <strong>{perkSummary.totalPerkRanks}</strong>
              </span>
              <button
                type="button"
                onClick={handleResetAllPerks}
                disabled={perkSummary.activePerkCount === 0}
                className="btn-stone rounded px-3 py-1.5 text-[11px] uppercase"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Reset All Perks
              </button>
            </div>
          }
        >
          {!buildsCatalog ? (
            <div className="stone-inset flex flex-col gap-3 rounded-md p-4">
              <div className="flex items-start gap-2.5 text-xs text-ash">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden="true" />
                <p>
                  The Perks catalog (<code className="font-mono text-parchment">builds.json</code>)
                  is not loaded yet. Active non-zero perk slots stored in your save are listed below
                  for inspection or adjustment.
                </p>
              </div>

              {perkSummary.rawActiveIndices.length > 0 ? (
                <div className="grid gap-2 border-t border-gold-dim/20 pt-3 sm:grid-cols-2 lg:grid-cols-3">
                  {perkSummary.rawActiveIndices.map(({ id, rank }) => (
                    <div
                      key={id}
                      className="stone-card flex items-center justify-between gap-2 rounded px-3 py-2 text-xs"
                    >
                      <span className="font-mono text-parchment">
                        Perk #{id}{' '}
                        <span className="text-[10px] text-rune">({formatHexId(id)})</span>
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleSetPerkRank(id, 0)}
                          className="btn-stone rounded px-1.5 py-0.5 font-mono text-[10px]"
                        >
                          0
                        </button>
                        <input
                          type="number"
                          min={0}
                          max={MAX_PERK_INT8}
                          value={rank}
                          onChange={(e) => {
                            const val = parseSafeInt(e.target.value, rank);
                            handleSetPerkRank(id, val, MAX_PERK_INT8);
                          }}
                          className="stone-input w-14 rounded px-1.5 py-0.5 text-center font-mono text-xs text-gold-bright"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="border-t border-gold-dim/20 pt-3 font-mono text-[11px] text-rune">
                  No active perk ranks found in hero.perks[0..799].
                </p>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {/* Search & Active Only Controls */}
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative min-w-[220px] flex-1">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-rune"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={perkSearch}
                    onChange={(e) => setPerkSearch(e.target.value)}
                    placeholder="Search perks by name, description, category, or #ID..."
                    className="stone-input w-full rounded py-2 pr-8 pl-9 text-xs"
                  />
                  {perkSearch && (
                    <button
                      type="button"
                      onClick={() => setPerkSearch('')}
                      aria-label="Clear perk search"
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 cursor-pointer text-rune hover:text-parchment"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <label className="stone-inset inline-flex cursor-pointer items-center gap-2 rounded px-3 py-2 text-xs text-parchment transition-colors hover:border-gold/60">
                  <input
                    type="checkbox"
                    checked={perkActiveOnly}
                    onChange={(e) => setPerkActiveOnly(e.target.checked)}
                    className="h-3.5 w-3.5 cursor-pointer accent-gold"
                  />
                  <span>Active Only</span>
                  <span className="font-mono text-[10px] text-rarity-set">
                    ({perkSummary.activePerkCount})
                  </span>
                </label>
              </div>

              {/* Dynamic Category Filter Chips */}
              {perkCategories.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 font-mono text-[10px] tracking-wider text-ash uppercase">
                    Category:
                  </span>
                  <button
                    type="button"
                    onClick={() => setPerkCategory('all')}
                    className={`cursor-pointer rounded border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      perkCategory === 'all'
                        ? 'border-gold bg-gold/15 text-gold-bright'
                        : 'border-gold-dim/30 bg-stone-recessed text-ash hover:border-gold-dim/70 hover:text-parchment'
                    }`}
                  >
                    All{' '}
                    <span className="ml-1 font-mono text-[10px] opacity-80">
                      ({allPerks.length})
                    </span>
                  </button>
                  {perkCategories.map(({ name, count }) => {
                    const selected = perkCategory === name;
                    return (
                      <button
                        key={name}
                        type="button"
                        onClick={() => setPerkCategory(selected ? 'all' : name)}
                        className={`cursor-pointer rounded border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          selected
                            ? 'border-gold bg-gold/15 text-gold-bright'
                            : 'border-gold-dim/30 bg-stone-recessed text-ash hover:border-gold-dim/70 hover:text-parchment'
                        }`}
                      >
                        {name}{' '}
                        <span className="ml-1 font-mono text-[10px] opacity-80">({count})</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Results Summary & Top Pagination */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ash">
                <span className="font-mono text-[11px]">
                  {filteredPerks.length === 0
                    ? '0 matching perks'
                    : `Showing ${safePerkPage * PERKS_PAGE_SIZE + 1}–${Math.min(
                        (safePerkPage + 1) * PERKS_PAGE_SIZE,
                        filteredPerks.length,
                      )} of ${filteredPerks.length} perks`}
                </span>

                {totalPerkPages > 1 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPerkPage((p) => Math.max(0, p - 1))}
                      disabled={safePerkPage <= 0}
                      className="btn-stone rounded px-2 py-1 text-[11px]"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                      Prev
                    </button>
                    <span className="px-2 font-mono text-[11px] text-parchment">
                      {safePerkPage + 1} / {totalPerkPages}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPerkPage((p) => Math.min(totalPerkPages - 1, p + 1))}
                      disabled={safePerkPage >= totalPerkPages - 1}
                      className="btn-stone rounded px-2 py-1 text-[11px]"
                    >
                      Next
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>

              {/* Paginated Perk Rows */}
              {pagedPerks.length === 0 ? (
                <div className="stone-inset rounded-md py-10 text-center text-xs text-ash">
                  No perks match your current search or filter settings.
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {pagedPerks.map((perk: PerkEntry) => {
                    const rank =
                      perk.id >= 0 && perk.id < hero.perks.length
                        ? (hero.perks[perk.id] ?? 0)
                        : 0;
                    const effectiveMaxRank = clampNum(perk.maxRank || 1, 1, MAX_PERK_INT8);
                    const isActive = rank > 0;
                    const isOtherSubclass =
                      perk.subclassMask !== undefined &&
                      !isSpellSubclassBitSet(perk.subclassMask, compositeSubclassId);

                    return (
                      <div
                        key={perk.id}
                        className={`stone-card flex flex-wrap items-center justify-between gap-3 rounded-md px-3.5 py-2.5 transition-colors ${
                          isActive ? 'border-gold/60' : ''
                        }`}
                      >
                        <div className="min-w-[220px] flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`font-display text-xs font-bold tracking-wide ${
                                isActive ? 'text-gold-bright' : 'text-parchment'
                              }`}
                            >
                              {perk.name}
                            </span>
                            <span
                              className="font-mono text-[10px] text-rune"
                              title={`Perk index ${perk.id} (${formatHexId(perk.id)})`}
                            >
                              #{perk.id}
                            </span>
                            {perk.category && (
                              <span className="rounded border border-gold-dim/35 bg-obsidian/80 px-1.5 py-0.5 font-mono text-[10px] text-ash">
                                {perk.category}
                              </span>
                            )}
                            {isOtherSubclass && (
                              <span className="rounded border border-rarity-rare/40 bg-rarity-rare/10 px-1.5 py-0.5 font-mono text-[10px] text-rarity-rare">
                                Other Subclass
                              </span>
                            )}
                          </div>
                          {perk.description && (
                            <p className="mt-1 text-xs leading-relaxed text-ash">
                              {perk.description}
                            </p>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleSetPerkRank(perk.id, 0, effectiveMaxRank)}
                            disabled={rank === 0}
                            className="btn-stone h-7 rounded px-2 font-mono text-[10px] uppercase"
                            title="Set perk rank to 0"
                          >
                            0
                          </button>

                          <button
                            type="button"
                            onClick={() => handleSetPerkRank(perk.id, rank - 1, effectiveMaxRank)}
                            disabled={rank <= 0}
                            aria-label={`Decrease ${perk.name} rank`}
                            className="btn-stone flex h-7 w-7 items-center justify-center rounded p-0"
                          >
                            <Minus className="h-3 w-3" aria-hidden="true" />
                          </button>

                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min={0}
                              max={effectiveMaxRank}
                              aria-label={`${perk.name} rank`}
                              value={rank}
                              onChange={(e) => {
                                const parsed = parseSafeInt(e.target.value, rank);
                                handleSetPerkRank(perk.id, parsed, effectiveMaxRank);
                              }}
                              className={`stone-input h-7 w-14 rounded px-1.5 text-center font-mono text-xs font-semibold ${
                                rank > effectiveMaxRank
                                  ? 'border-rarity-rare text-rarity-rare'
                                  : isActive
                                    ? 'text-gold-bright'
                                    : 'text-ash'
                              }`}
                            />
                            <span className="w-8 font-mono text-[11px] text-rune">
                              / {effectiveMaxRank}
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleSetPerkRank(perk.id, rank + 1, effectiveMaxRank)}
                            disabled={rank >= effectiveMaxRank}
                            aria-label={`Increase ${perk.name} rank`}
                            className="btn-stone flex h-7 w-7 items-center justify-center rounded p-0"
                          >
                            <Plus className="h-3 w-3" aria-hidden="true" />
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              handleSetPerkRank(perk.id, effectiveMaxRank, effectiveMaxRank)
                            }
                            disabled={rank === effectiveMaxRank}
                            className="btn-gold h-7 rounded px-2 font-mono text-[10px] uppercase"
                            title={`Set perk rank to max (${effectiveMaxRank})`}
                          >
                            Max
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Bottom Pagination Bar */}
              {totalPerkPages > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gold-dim/25 pt-3 text-xs text-ash">
                  <span className="font-mono text-[11px]">
                    Page {safePerkPage + 1} of {totalPerkPages} ({filteredPerks.length} matching
                    perks)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPerkPage((p) => Math.max(0, p - 1))}
                      disabled={safePerkPage <= 0}
                      className="btn-stone rounded px-2.5 py-1 text-[11px]"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                      Prev
                    </button>
                    <button
                      type="button"
                      onClick={() => setPerkPage((p) => Math.min(totalPerkPages - 1, p + 1))}
                      disabled={safePerkPage >= totalPerkPages - 1}
                      className="btn-stone rounded px-2.5 py-1 text-[11px]"
                    >
                      Next
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </StonePanel>
      )}
    </div>
  );
}
