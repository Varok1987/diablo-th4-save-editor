import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Anvil,
  ArrowUpDown,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Coins,
  Crown,
  Flame,
  Gem,
  Grid2x2,
  Layers,
  PackagePlus,
  RotateCcw,
  Search,
  Shield,
  Sparkles,
  Swords,
  X,
} from 'lucide-react';
import { ItemSprite } from '@/components/ItemSprite';
import { RarityBadge } from '@/components/RarityBadge';
import { StonePanel } from '@/components/StonePanel';
import {
  MAX_CRAFT_TIER,
  MAX_GOLD_STACK_NORMAL,
  MAX_SOCKETS,
  createBaseOrGemOrSigilPkItem,
  createGemPkItem,
  createGoldPkItem,
  createUniqueOrSetPkItem,
  getGemBonusText,
  getGemSpriteCurs,
  getUniqueSpriteCurs,
  isGemItemId,
  isSigilItemId,
  setItemSockets,
} from '@/engine';
import type { GameCatalogs, GemEntry, ItemDataEntry, SetEntry, UniqueEntry } from '@/types/catalog';
import type { PkItem } from '@/types/save';
import type { SpawnTargetContainer } from '@/types/ui';

export interface ItemSpawnerProps {
  catalogs: GameCatalogs | null;
  heroLevel: number;
  activeStashPage: number;
  onSpawnItem: (
    item: PkItem,
    target: SpawnTargetContainer,
    stashPage?: number,
  ) => void;
  onSpawnBatch?: (
    items: PkItem[],
    target: SpawnTargetContainer,
    stashPage?: number,
  ) => void;
}

type ForgeTabId = 'uniques' | 'sets' | 'gems' | 'sigils' | 'base';
type SlotCategoryFilter =
  | 'all'
  | 'weapons'
  | 'armor'
  | 'helms'
  | 'shields'
  | 'rings'
  | 'amulets'
  | 'belts'
  | 'gloves'
  | 'boots'
  | 'consumables'
  | 'quest';
type WeaponSubFilter =
  | 'all'
  | '1h_swords'
  | '2h_swords'
  | 'axes'
  | 'bows'
  | '1h_maces'
  | '2h_maces'
  | 'staves'
  | 'orbs'
  | 'claws'
  | 'throwing'
  | 'traps'
  | 'firearms';
type ArmorSubFilter = 'all' | 'light' | 'medium' | 'heavy';
type CatalogSortOption = 'name_asc' | 'lvl_asc' | 'lvl_desc' | 'id_asc';
type BaseQualityOption = 'normal' | 'magic' | 'rare' | 'crafted';
type SigilQualityOption = 'rare' | 'magic' | 'normal';

const PAGE_SIZE = 40;
const ROMAN_GRADES = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'] as const;
const SOCKET_COUNT_OPTIONS = [0, 1, 2, 3, 4, 5, 6] as const;

const LEVEL_TIER_PRESETS: ReadonlyArray<{
  readonly id: string;
  readonly label: string;
  readonly min: string;
  readonly max: string;
}> = [
  { id: 'all', label: 'All Lv', min: '', max: '' },
  { id: '1-20', label: '1–20', min: '1', max: '20' },
  { id: '21-45', label: '21–45', min: '21', max: '45' },
  { id: '46-70', label: '46–70', min: '46', max: '70' },
  { id: '71+', label: '71+', min: '71', max: '' },
];

const UNIQUE_TIER1_TABS: ReadonlyArray<{
  readonly id: SlotCategoryFilter;
  readonly label: string;
}> = [
  { id: 'all', label: 'All' },
  { id: 'weapons', label: 'Weapons' },
  { id: 'armor', label: 'Armor' },
  { id: 'helms', label: 'Helms' },
  { id: 'shields', label: 'Shields' },
  { id: 'rings', label: 'Rings' },
  { id: 'amulets', label: 'Amulets' },
  { id: 'belts', label: 'Belts' },
  { id: 'gloves', label: 'Gloves' },
  { id: 'boots', label: 'Boots' },
];

const BASE_TIER1_TABS: ReadonlyArray<{
  readonly id: SlotCategoryFilter;
  readonly label: string;
}> = [
  ...UNIQUE_TIER1_TABS,
  { id: 'consumables', label: 'Consumables / Misc' },
  { id: 'quest', label: 'Quest / Special' },
];

const WEAPON_SUB_TABS: ReadonlyArray<{
  readonly id: WeaponSubFilter;
  readonly label: string;
}> = [
  { id: 'all', label: 'All Weapons' },
  { id: '1h_swords', label: '1H Swords & Daggers' },
  { id: '2h_swords', label: '2H Swords' },
  { id: 'axes', label: 'Axes' },
  { id: 'bows', label: 'Bows' },
  { id: '1h_maces', label: '1H Clubs & Maces' },
  { id: '2h_maces', label: '2H Mauls & Maces' },
  { id: 'staves', label: 'Staves' },
  { id: 'orbs', label: 'Orbs / Spheres' },
  { id: 'claws', label: 'Claws' },
  { id: 'throwing', label: 'Throwing & Flasks' },
  { id: 'traps', label: 'Traps' },
  { id: 'firearms', label: 'Firearms' },
];

const ARMOR_SUB_TABS: ReadonlyArray<{
  readonly id: ArmorSubFilter;
  readonly label: string;
}> = [
  { id: 'all', label: 'All Armor' },
  { id: 'light', label: 'Light Armor' },
  { id: 'medium', label: 'Medium Armor' },
  { id: 'heavy', label: 'Heavy Armor' },
];

const SORT_OPTIONS: ReadonlyArray<{
  readonly id: CatalogSortOption;
  readonly label: string;
}> = [
  { id: 'name_asc', label: 'Name A–Z' },
  { id: 'lvl_asc', label: 'Min Lv ↑' },
  { id: 'lvl_desc', label: 'Min Lv ↓' },
  { id: 'id_asc', label: 'ID' },
];

interface QuickStatFilterPreset {
  readonly id: string;
  readonly label: string;
  readonly pattern: RegExp;
}

const QUICK_STAT_FILTERS: readonly QuickStatFilterPreset[] = [
  { id: 'crit', label: 'Crit', pattern: /\bcrit(?:ical)?\b/i },
  {
    id: 'life_steal',
    label: 'Life Leech',
    pattern: /life\s*(?:steal|leech)|(?:steals?|leech(?:es)?)[^,\n]*\blife\b/i,
  },
  {
    id: 'mana_steal',
    label: 'Mana Leech',
    pattern: /mana\s*(?:steal|leech)|(?:steals?|leech(?:es)?)[^,\n]*\bmana\b/i,
  },
  {
    id: 'all_resist',
    label: 'All Resist',
    pattern: /all\s*(?:elemental\s*)?resist(?:ance)?s?|resist(?:ance)?s?\s*(?:to\s*)?all\b/i,
  },
  {
    id: 'magic_find',
    label: 'Magic Find',
    pattern: /magic\s*find|finding\s*magic|chance\s*of\s*finding\s*magic/i,
  },
  {
    id: 'spells',
    label: '+Spells',
    pattern: /spells?\s+are\s+increased|\+\d+[^\n]*spell|spell\s*level|\ball\s*spells\b|\+spells/i,
  },
  {
    id: 'all_stats',
    label: 'All Stats',
    pattern: /all\s*(?:attributes|stats)/i,
  },
  {
    id: 'fast_speed',
    label: 'Fast Attack / FHR',
    pattern: /\bfast(?:er|est)?\s+(?:attack|hit\s+recovery|block|cast)/i,
  },
  {
    id: 'minions',
    label: 'Minions',
    pattern: /\bsummoned\s+minions?\b|\bminion\b/i,
  },
  { id: 'sockets', label: 'Sockets', pattern: /\bsocket(?:ed|s)?\b/i },
];

const QUICK_STAT_BY_ID: ReadonlyMap<string, QuickStatFilterPreset> = new Map(
  QUICK_STAT_FILTERS.map((preset) => [preset.id, preset]),
);

function tokenizeQuery(raw: string): string[] {
  return raw
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((tok) => tok.length > 0);
}

function matchesSearchTokens(haystackLower: string, tokens: readonly string[]): boolean {
  for (const token of tokens) {
    if (token === '+spells' || token === '+spell') {
      if (!/spells?\s+are\s+increased|\+\d+[^\n]*spell|all\s*spell|\+spell/i.test(haystackLower)) {
        return false;
      }
      continue;
    }
    if (!haystackLower.includes(token)) return false;
  }
  return true;
}

function matchesQuickStat(affixText: string, statFilterId: string): boolean {
  if (!statFilterId) return true;
  const preset = QUICK_STAT_BY_ID.get(statFilterId);
  if (!preset) return true;
  return preset.pattern.test(affixText);
}

const GEM_FAMILY_COLORS: Readonly<Record<string, string>> = {
  Ruby: '#ef4444',
  Amber: '#f59e0b',
  Sapphire: '#3b82f6',
  Topaz: '#eab308',
  Amethyst: '#c084fc',
  Diamond: '#e0f2fe',
  Sodalite: '#60a5fa',
  Onyx: '#94a3b8',
  Spinel: '#fb7185',
  Garnet: '#dc2626',
  Citrine: '#fde047',
  Chrysolite: '#4ade80',
};

function formatRomanGrade(grade: number): string {
  return ROMAN_GRADES[grade] ?? String(grade);
}

function getGemColor(typeName: string): string {
  return GEM_FAMILY_COLORS[typeName] ?? '#e066ff';
}

function classifySlotCategory(
  item: ItemDataEntry | undefined,
): Exclude<SlotCategoryFilter, 'all'> | null {
  if (!item) return null;
  if (item.iClass === 1) return 'weapons';
  if (item.iLoc === 3) return 'armor';
  if (item.iLoc === 4) return 'helms';
  if (item.iType === 5) return 'shields';
  if (item.iLoc === 5) return 'rings';
  if (item.iLoc === 6) return 'amulets';
  if (item.iLoc === 9) return 'belts';
  if (item.iLoc === 10) return 'gloves';
  if (item.iLoc === 11) return 'boots';
  if (item.iClass === 5) return 'quest';
  if (
    (item.iClass === 3 &&
      item.iLoc === 7 &&
      !isGemItemId(item.id) &&
      !isSigilItemId(item.id)) ||
    item.iClass === 4
  ) {
    return 'consumables';
  }
  return null;
}

function classifyWeaponSub(
  item: ItemDataEntry | undefined,
): Exclude<WeaponSubFilter, 'all'> | null {
  if (!item || item.iClass !== 1) return null;
  if (item.iType === 1) return item.iLoc === 2 ? '2h_swords' : '1h_swords';
  if (item.iType === 2) return 'axes';
  if (item.iType === 3) return 'bows';
  if (item.iType === 4) return item.iLoc === 2 ? '2h_maces' : '1h_maces';
  if (item.iType === 10) return item.iLoc === 1 ? 'orbs' : 'staves';
  if (item.iType === 20) return 'claws';
  if (item.iType === 18 || item.iType === 21 || item.iType === 22) return 'throwing';
  if (item.iType === 19) return 'traps';
  if (item.iType === 23) return 'firearms';
  return null;
}

function classifyArmorSub(
  item: ItemDataEntry | undefined,
): Exclude<ArmorSubFilter, 'all'> | null {
  if (!item || item.iLoc !== 3) return null;
  if (item.iType === 6) return 'light';
  if (item.iType === 8) return 'medium';
  if (item.iType === 9) return 'heavy';
  return null;
}

function isSocketableBaseItem(item: ItemDataEntry): boolean {
  if (item.id === 0 || isGemItemId(item.id) || isSigilItemId(item.id)) return false;
  return item.iClass === 1 || item.iClass === 2 || item.iLoc === 5 || item.iLoc === 6;
}

function parseOptionalInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function clampInt(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.trunc(val)));
}

export function ItemSpawner({
  catalogs,
  heroLevel,
  activeStashPage,
  onSpawnItem,
  onSpawnBatch,
}: ItemSpawnerProps) {
  // Forge mode & filter states
  const [activeTab, setActiveTab] = useState<ForgeTabId>('uniques');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [minLvlInput, setMinLvlInput] = useState<string>('');
  const [maxLvlInput, setMaxLvlInput] = useState<string>('');
  const [page, setPage] = useState<number>(1);

  // Mode-specific filter controls
  const [includeRawUniques, setIncludeRawUniques] = useState<boolean>(false);
  const [uniqueSlot, setUniqueSlot] = useState<SlotCategoryFilter>('all');
  const [uniqueWeaponSub, setUniqueWeaponSub] = useState<WeaponSubFilter>('all');
  const [uniqueArmorSub, setUniqueArmorSub] = useState<ArmorSubFilter>('all');
  const [uniqueSort, setUniqueSort] = useState<CatalogSortOption>('name_asc');
  const [statFilter, setStatFilter] = useState<string>('');
  const [expandedAffixUIds, setExpandedAffixUIds] = useState<Record<number, boolean>>({});
  const [gemGradeFilter, setGemGradeFilter] = useState<number | 'all'>(10);
  const [gemFamilyFilter, setGemFamilyFilter] = useState<string>('all');
  const [sigilQuality, setSigilQuality] = useState<SigilQualityOption>('rare');
  const [baseSlot, setBaseSlot] = useState<SlotCategoryFilter>('all');
  const [baseWeaponSub, setBaseWeaponSub] = useState<WeaponSubFilter>('all');
  const [baseArmorSub, setBaseArmorSub] = useState<ArmorSubFilter>('all');
  const [baseSort, setBaseSort] = useState<CatalogSortOption>('name_asc');
  const [baseQuality, setBaseQuality] = useState<BaseQualityOption>('rare');
  const [baseCraftTier, setBaseCraftTier] = useState<number>(1);
  const [goldPileAmount, setGoldPileAmount] = useState<number>(100_000);
  const [collapsedSets, setCollapsedSets] = useState<Record<number, boolean>>({});

  // Spawn configurator panel states
  const [targetContainer, setTargetContainer] = useState<SpawnTargetContainer>('invList');
  const [stashPage, setStashPage] = useState<number>(() => clampInt(activeStashPage, 0, 99));
  const [identified, setIdentified] = useState<boolean>(true);
  const [itemLevel, setItemLevel] = useState<number>(() => Math.max(1, heroLevel));
  const [ilvlDirty, setIlvlDirty] = useState<boolean>(false);
  const [preSocketCount, setPreSocketCount] = useState<number>(0);
  const [preFillGemId, setPreFillGemId] = useState<number>(0);
  const [preFillGradeXOnly, setPreFillGradeXOnly] = useState<boolean>(true);
  const [lastForgedLabel, setLastForgedLabel] = useState<string | null>(null);

  // Keep stashPage synced when user switches tabs in Stash view
  useEffect(() => {
    setStashPage(clampInt(activeStashPage, 0, 99));
  }, [activeStashPage]);

  // Keep default itemLevel aligned with heroLevel until user manually customizes it
  useEffect(() => {
    if (!ilvlDirty) {
      setItemLevel(Math.max(1, heroLevel));
    }
  }, [heroLevel, ilvlDirty]);

  // Reset pagination whenever filters, sub-tabs, or sort change
  useEffect(() => {
    setPage(1);
  }, [
    activeTab,
    searchQuery,
    statFilter,
    minLvlInput,
    maxLvlInput,
    includeRawUniques,
    uniqueSlot,
    uniqueWeaponSub,
    uniqueArmorSub,
    uniqueSort,
    gemGradeFilter,
    gemFamilyFilter,
    baseSlot,
    baseWeaponSub,
    baseArmorSub,
    baseSort,
  ]);

  // Catalog derived collections
  const catalogCounts = useMemo(() => {
    if (!catalogs) {
      return {
        trueUniques: 0,
        allUniques: 0,
        sets: 0,
        setPieces: 0,
        gems: 0,
        sigils: 0,
        baseItems: 0,
      };
    }
    let trueUniques = 0;
    let allUniques = 0;
    let setPieces = 0;
    for (const u of catalogs.uniques) {
      if (u.setId >= 0) {
        setPieces++;
      } else {
        allUniques++;
        if (u.uidMatched) trueUniques++;
      }
    }
    const sigils = catalogs.items.filter((it) => isSigilItemId(it.id)).length;
    return {
      trueUniques,
      allUniques,
      sets: catalogs.sets.length,
      setPieces,
      gems: catalogs.gems.length,
      sigils,
      baseItems: catalogs.items.length,
    };
  }, [catalogs]);

  const gemFamilies = useMemo(() => {
    if (!catalogs) return [] as string[];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const g of catalogs.gems) {
      if (!seen.has(g.typeName)) {
        seen.add(g.typeName);
        out.push(g.typeName);
      }
    }
    return out;
  }, [catalogs]);

  const preFillGemOptions = useMemo(() => {
    if (!catalogs) return [] as GemEntry[];
    return preFillGradeXOnly
      ? catalogs.gems.filter((g) => g.grade === 10)
      : catalogs.gems;
  }, [catalogs, preFillGradeXOnly]);

  const selectedPreFillGem = useMemo(
    () => (preFillGemId > 0 ? (catalogs?.gemByItemId.get(preFillGemId) ?? null) : null),
    [catalogs, preFillGemId],
  );

  // Uniques pool matching search + stat filter + level range + raw toggle (used for live Tier 1 / Tier 2 counts)
  const uniqueSearchPool = useMemo(() => {
    if (!catalogs || activeTab !== 'uniques') return [] as UniqueEntry[];
    const tokens = tokenizeQuery(searchQuery);
    const minLvl = parseOptionalInt(minLvlInput);
    const maxLvl = parseOptionalInt(maxLvlInput);

    return catalogs.uniques.filter((u) => {
      if (u.setId >= 0) return false;
      if (!includeRawUniques && !u.uidMatched) return false;
      if (minLvl !== null && u.minLvl < minLvl) return false;
      if (maxLvl !== null && u.minLvl > maxLvl) return false;

      const affixJoined = u.affixes && u.affixes.length > 0 ? u.affixes.join(' ') : '';
      if (statFilter && !matchesQuickStat(affixJoined, statFilter)) return false;

      if (tokens.length > 0) {
        const base = catalogs.itemById.get(u.baseIdx);
        const baseName = base?.name ?? '';
        const hay = `${u.name} ${baseName} ${u.uIdx} ${u.baseIdx} ${affixJoined}`.toLowerCase();
        if (!matchesSearchTokens(hay, tokens)) return false;
      }
      return true;
    });
  }, [
    catalogs,
    activeTab,
    searchQuery,
    statFilter,
    minLvlInput,
    maxLvlInput,
    includeRawUniques,
  ]);

  const uniqueCategoryCounts = useMemo(() => {
    const tier1: Record<SlotCategoryFilter, number> = {
      all: uniqueSearchPool.length,
      weapons: 0,
      armor: 0,
      helms: 0,
      shields: 0,
      rings: 0,
      amulets: 0,
      belts: 0,
      gloves: 0,
      boots: 0,
      consumables: 0,
      quest: 0,
    };
    const weaponSubs: Record<WeaponSubFilter, number> = {
      all: 0,
      '1h_swords': 0,
      '2h_swords': 0,
      axes: 0,
      bows: 0,
      '1h_maces': 0,
      '2h_maces': 0,
      staves: 0,
      orbs: 0,
      claws: 0,
      throwing: 0,
      traps: 0,
      firearms: 0,
    };
    const armorSubs: Record<ArmorSubFilter, number> = {
      all: 0,
      light: 0,
      medium: 0,
      heavy: 0,
    };

    if (!catalogs) return { tier1, weaponSubs, armorSubs };

    for (const u of uniqueSearchPool) {
      const base = catalogs.itemById.get(u.baseIdx);
      const slot = classifySlotCategory(base);
      if (slot) {
        tier1[slot]++;
        if (slot === 'weapons') {
          weaponSubs.all++;
          const wSub = classifyWeaponSub(base);
          if (wSub) weaponSubs[wSub]++;
        } else if (slot === 'armor') {
          armorSubs.all++;
          const aSub = classifyArmorSub(base);
          if (aSub) armorSubs[aSub]++;
        }
      }
    }

    return { tier1, weaponSubs, armorSubs };
  }, [catalogs, uniqueSearchPool]);

  // Filtered & Sorted Uniques
  const filteredUniques = useMemo(() => {
    if (!catalogs || activeTab !== 'uniques') return [] as UniqueEntry[];

    const matched = uniqueSearchPool.filter((u) => {
      if (uniqueSlot === 'all') return true;
      const base = catalogs.itemById.get(u.baseIdx);
      const slot = classifySlotCategory(base);
      if (slot !== uniqueSlot) return false;
      if (uniqueSlot === 'weapons' && uniqueWeaponSub !== 'all') {
        return classifyWeaponSub(base) === uniqueWeaponSub;
      }
      if (uniqueSlot === 'armor' && uniqueArmorSub !== 'all') {
        return classifyArmorSub(base) === uniqueArmorSub;
      }
      return true;
    });

    const sorted = [...matched];
    sorted.sort((a, b) => {
      switch (uniqueSort) {
        case 'lvl_asc':
          return a.minLvl - b.minLvl || a.name.localeCompare(b.name) || a.uIdx - b.uIdx;
        case 'lvl_desc':
          return b.minLvl - a.minLvl || a.name.localeCompare(b.name) || a.uIdx - b.uIdx;
        case 'id_asc':
          return a.uIdx - b.uIdx;
        case 'name_asc':
        default:
          return a.name.localeCompare(b.name) || a.minLvl - b.minLvl || a.uIdx - b.uIdx;
      }
    });
    return sorted;
  }, [
    catalogs,
    activeTab,
    uniqueSearchPool,
    uniqueSlot,
    uniqueWeaponSub,
    uniqueArmorSub,
    uniqueSort,
  ]);

  // Filtered Sets (grouped by SetEntry with resolved UniqueEntry pieces)
  const filteredSets = useMemo(() => {
    if (!catalogs || activeTab !== 'sets') {
      return [] as Array<{ set: SetEntry; pieces: UniqueEntry[]; minLvl: number; maxLvl: number }>;
    }
    const tokens = tokenizeQuery(searchQuery);
    const minLvl = parseOptionalInt(minLvlInput);
    const maxLvl = parseOptionalInt(maxLvlInput);

    const groups: Array<{ set: SetEntry; pieces: UniqueEntry[]; minLvl: number; maxLvl: number }> =
      [];

    for (const setEntry of catalogs.sets) {
      const pieces: UniqueEntry[] = [];
      for (const uIdx of setEntry.pieceUIds) {
        const piece = catalogs.uniqueById.get(uIdx);
        if (piece) pieces.push(piece);
      }
      if (pieces.length === 0) continue;

      const setMin = Math.min(...pieces.map((p) => p.minLvl));
      const setMax = Math.max(...pieces.map((p) => p.minLvl));
      if (minLvl !== null && setMax < minLvl) continue;
      if (maxLvl !== null && setMin > maxLvl) continue;

      const bonusText = setEntry.bonuses
        ? setEntry.bonuses.flatMap((tier) => tier.lines).join(' ')
        : '';
      const allPiecesAffixText = pieces
        .flatMap((p) => p.affixes ?? [])
        .join(' ');
      const setStatText = `${bonusText} ${allPiecesAffixText}`;

      if (statFilter && !matchesQuickStat(setStatText, statFilter)) continue;

      if (tokens.length > 0) {
        const setHay = `${setEntry.name} ${setEntry.setId} ${bonusText}`.toLowerCase();
        const setDirectMatch = matchesSearchTokens(setHay, tokens);
        if (setDirectMatch) {
          groups.push({ set: setEntry, pieces, minLvl: setMin, maxLvl: setMax });
          continue;
        }
        const matchingPieces = pieces.filter((p) => {
          const baseName = catalogs.itemById.get(p.baseIdx)?.name ?? '';
          const pieceAffixes = p.affixes ? p.affixes.join(' ') : '';
          const pieceHay =
            `${setEntry.name} ${p.name} ${baseName} ${p.uIdx} ${pieceAffixes} ${bonusText}`.toLowerCase();
          return (
            matchesSearchTokens(pieceHay, tokens) &&
            (!statFilter ||
              matchesQuickStat(`${pieceAffixes} ${bonusText}`, statFilter))
          );
        });
        if (matchingPieces.length === 0) continue;
        groups.push({ set: setEntry, pieces: matchingPieces, minLvl: setMin, maxLvl: setMax });
      } else {
        groups.push({ set: setEntry, pieces, minLvl: setMin, maxLvl: setMax });
      }
    }

    return groups;
  }, [catalogs, activeTab, searchQuery, statFilter, minLvlInput, maxLvlInput]);

  // Filtered Gems
  const filteredGems = useMemo(() => {
    if (!catalogs || activeTab !== 'gems') return [] as GemEntry[];
    const q = searchQuery.trim().toLowerCase();
    return catalogs.gems.filter((gem) => {
      if (gemGradeFilter !== 'all' && gem.grade !== gemGradeFilter) return false;
      if (gemFamilyFilter !== 'all' && gem.typeName !== gemFamilyFilter) return false;
      if (q.length > 0) {
        const roman = formatRomanGrade(gem.grade).toLowerCase();
        const hay =
          `${gem.name} ${gem.typeName} grade ${gem.grade} ${roman} ${gem.weaponText} ${gem.armorText} ${gem.itemId}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [catalogs, activeTab, searchQuery, gemGradeFilter, gemFamilyFilter]);

  // Sigils (5 entries: 2504..2508)
  const sigilEntries = useMemo(() => {
    if (!catalogs || activeTab !== 'sigils') return [] as ItemDataEntry[];
    const q = searchQuery.trim().toLowerCase();
    return catalogs.items.filter((it) => {
      if (!isSigilItemId(it.id)) return false;
      if (q.length > 0) {
        return `${it.name} sigil ${it.id} 0x${it.id.toString(16)}`.toLowerCase().includes(q);
      }
      return true;
    });
  }, [catalogs, activeTab, searchQuery]);

  // Base Gear pool matching search + level range (used for live Tier 1 / Tier 2 counts)
  const baseSearchPool = useMemo(() => {
    if (!catalogs || activeTab !== 'base') return [] as ItemDataEntry[];
    const q = searchQuery.trim().toLowerCase();
    const minLvl = parseOptionalInt(minLvlInput);
    const maxLvl = parseOptionalInt(maxLvlInput);

    return catalogs.items.filter((it) => {
      if (minLvl !== null && it.qlvl < minLvl) return false;
      if (maxLvl !== null && it.qlvl > maxLvl) return false;
      if (q.length > 0) {
        const hay = `${it.name} ${it.shortName} ${it.id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [catalogs, activeTab, searchQuery, minLvlInput, maxLvlInput]);

  const baseCategoryCounts = useMemo(() => {
    const tier1: Record<SlotCategoryFilter, number> = {
      all: baseSearchPool.length,
      weapons: 0,
      armor: 0,
      helms: 0,
      shields: 0,
      rings: 0,
      amulets: 0,
      belts: 0,
      gloves: 0,
      boots: 0,
      consumables: 0,
      quest: 0,
    };
    const weaponSubs: Record<WeaponSubFilter, number> = {
      all: 0,
      '1h_swords': 0,
      '2h_swords': 0,
      axes: 0,
      bows: 0,
      '1h_maces': 0,
      '2h_maces': 0,
      staves: 0,
      orbs: 0,
      claws: 0,
      throwing: 0,
      traps: 0,
      firearms: 0,
    };
    const armorSubs: Record<ArmorSubFilter, number> = {
      all: 0,
      light: 0,
      medium: 0,
      heavy: 0,
    };

    for (const it of baseSearchPool) {
      const slot = classifySlotCategory(it);
      if (slot) {
        tier1[slot]++;
        if (slot === 'weapons') {
          weaponSubs.all++;
          const wSub = classifyWeaponSub(it);
          if (wSub) weaponSubs[wSub]++;
        } else if (slot === 'armor') {
          armorSubs.all++;
          const aSub = classifyArmorSub(it);
          if (aSub) armorSubs[aSub]++;
        }
      }
    }

    return { tier1, weaponSubs, armorSubs };
  }, [baseSearchPool]);

  // Filtered & Sorted Base Gear
  const filteredBaseItems = useMemo(() => {
    if (!catalogs || activeTab !== 'base') return [] as ItemDataEntry[];

    const matched = baseSearchPool.filter((it) => {
      if (baseSlot === 'all') return true;
      const slot = classifySlotCategory(it);
      if (slot !== baseSlot) return false;
      if (baseSlot === 'weapons' && baseWeaponSub !== 'all') {
        return classifyWeaponSub(it) === baseWeaponSub;
      }
      if (baseSlot === 'armor' && baseArmorSub !== 'all') {
        return classifyArmorSub(it) === baseArmorSub;
      }
      return true;
    });

    const sorted = [...matched];
    sorted.sort((a, b) => {
      switch (baseSort) {
        case 'lvl_asc':
          return a.qlvl - b.qlvl || a.name.localeCompare(b.name) || a.id - b.id;
        case 'lvl_desc':
          return b.qlvl - a.qlvl || a.name.localeCompare(b.name) || a.id - b.id;
        case 'id_asc':
          return a.id - b.id;
        case 'name_asc':
        default:
          return a.name.localeCompare(b.name) || a.qlvl - b.qlvl || a.id - b.id;
      }
    });
    return sorted;
  }, [catalogs, activeTab, baseSearchPool, baseSlot, baseWeaponSub, baseArmorSub, baseSort]);

  // Pagination helpers for Uniques and Base Gear
  const paginatedTotal =
    activeTab === 'uniques'
      ? filteredUniques.length
      : activeTab === 'base'
        ? filteredBaseItems.length
        : 0;
  const totalPages = Math.max(1, Math.ceil(paginatedTotal / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;

  const pagedUniques = useMemo(
    () =>
      activeTab === 'uniques'
        ? filteredUniques.slice(pageStart, pageStart + PAGE_SIZE)
        : [],
    [activeTab, filteredUniques, pageStart],
  );

  const pagedBaseItems = useMemo(
    () =>
      activeTab === 'base'
        ? filteredBaseItems.slice(pageStart, pageStart + PAGE_SIZE)
        : [],
    [activeTab, filteredBaseItems, pageStart],
  );

  // Apply configured pre-sockets via setItemSockets
  const applyConfiguredSockets = (pkItem: PkItem): PkItem => {
    if (preSocketCount <= 0) return pkItem;
    const gemIds =
      preFillGemId > 0
        ? Array.from({ length: preSocketCount }, () => preFillGemId)
        : [];
    setItemSockets(pkItem, preSocketCount, gemIds);
    return pkItem;
  };

  const dispatchSingle = (item: PkItem, label: string) => {
    const pageArg = targetContainer === 'sharedStash' ? stashPage : undefined;
    onSpawnItem(item, targetContainer, pageArg);
    setLastForgedLabel(label);
  };

  const dispatchBatch = (items: PkItem[], label: string) => {
    const pageArg = targetContainer === 'sharedStash' ? stashPage : undefined;
    if (onSpawnBatch) {
      onSpawnBatch(items, targetContainer, pageArg);
    } else {
      for (const it of items) {
        onSpawnItem(it, targetContainer, pageArg);
      }
    }
    setLastForgedLabel(label);
  };

  const buildUniqueOrSetItem = (unique: UniqueEntry): PkItem => {
    const baseData = catalogs?.itemById.get(unique.baseIdx) ?? null;
    const item = createUniqueOrSetPkItem(unique, baseData, {
      identified,
      iCreateLvl: Math.max(itemLevel, unique.minLvl, 1),
    });
    return applyConfiguredSockets(item);
  };

  const handleSpawnUnique = (unique: UniqueEntry) => {
    const item = buildUniqueOrSetItem(unique);
    dispatchSingle(item, unique.name);
  };

  const handleSpawnFullSet = (setEntry: SetEntry, pieces: UniqueEntry[]) => {
    const spawned = pieces.map((piece) => buildUniqueOrSetItem(piece));
    dispatchBatch(spawned, `${setEntry.name} (${spawned.length} pieces)`);
  };

  const handleSpawnGem = (gem: GemEntry, count = 1) => {
    if (count <= 1) {
      const item = createGemPkItem(gem, {
        identified,
        iCreateLvl: Math.max(1, itemLevel),
      });
      dispatchSingle(item, gem.name);
      return;
    }
    const items = Array.from({ length: count }, () =>
      createGemPkItem(gem, {
        identified,
        iCreateLvl: Math.max(1, itemLevel),
      }),
    );
    dispatchBatch(items, `${count}× ${gem.name}`);
  };

  const handleSpawnSigil = (sigil: ItemDataEntry, count = 1) => {
    const makeOne = () =>
      createBaseOrGemOrSigilPkItem(sigil, {
        quality: sigilQuality,
        identified,
        iCreateLvl: Math.max(1, itemLevel),
      });

    if (count <= 1) {
      dispatchSingle(makeOne(), `${sigilQuality.toUpperCase()} Sigil #${sigil.id}`);
      return;
    }
    const items = Array.from({ length: count }, makeOne);
    dispatchBatch(items, `${count}× ${sigilQuality.toUpperCase()} Sigil #${sigil.id}`);
  };

  const handleSpawnBaseItem = (itemData: ItemDataEntry) => {
    if (itemData.id === 0) {
      const safeGold = clampInt(goldPileAmount, 1, 0x7fffffff);
      const goldItem = createGoldPkItem(safeGold);
      dispatchSingle(goldItem, `${safeGold.toLocaleString('en-US')} Gold`);
      return;
    }

    if (isGemItemId(itemData.id)) {
      const gemEntry = catalogs?.gemByItemId.get(itemData.id);
      if (gemEntry) {
        handleSpawnGem(gemEntry, 1);
        return;
      }
    }

    const spawned = createBaseOrGemOrSigilPkItem(itemData, {
      quality: baseQuality,
      craftTier: baseQuality === 'crafted' ? baseCraftTier : 0,
      identified,
      iCreateLvl: Math.max(1, itemLevel),
    });

    if (isSocketableBaseItem(itemData)) {
      applyConfiguredSockets(spawned);
    }

    dispatchSingle(spawned, itemData.name);
  };

  const showPreSocketReloadHint =
    preSocketCount > 0 &&
    preFillGemId === 0 &&
    (activeTab === 'uniques' ||
      activeTab === 'sets' ||
      (activeTab === 'base' && (baseQuality === 'magic' || baseQuality === 'rare')));

  const preSocketsApplyToTab =
    activeTab === 'uniques' || activeTab === 'sets' || activeTab === 'base';

  return (
    <StonePanel
      title="Sanctuary Item Forge"
      subtitle="Spawn verified TH4 Uniques, full Sets, Grade I–X Gems, Rare Sigils, and Base Gear directly into your save"
      headerRight={
        lastForgedLabel ? (
          <span className="inline-flex items-center gap-1.5 rounded border border-gold-dim/45 bg-gold/10 px-2.5 py-1 text-[11px] text-gold-bright">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            Forged: <strong className="max-w-[200px] truncate">{lastForgedLabel}</strong>
          </span>
        ) : undefined
      }
    >
      {!catalogs ? (
        <div className="stone-inset flex flex-col items-center justify-center rounded-md py-12 text-center">
          <Anvil className="mb-3 h-7 w-7 animate-pulse text-gold-dim" aria-hidden="true" />
          <p className="font-display text-sm text-parchment uppercase">
            Loading TH4 Game Catalogs…
          </p>
          <p className="mt-1 text-xs text-ash">
            Indexing 4,297 Uniques, 26 Sets, 120 Gems, 5 Sigils, and 2,895 Base Items.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {/* Spawn Configurator Panel */}
          <div className="stone-card rounded-md p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Anvil className="h-4 w-4 text-gold" aria-hidden="true" />
                <h3 className="font-display text-xs font-semibold tracking-wider text-gold-bright uppercase">
                  Spawn Configurator
                </h3>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px] text-ash">
                <span>
                  Target:{' '}
                  <strong className="text-parchment">
                    {targetContainer === 'invList'
                      ? 'Backpack (10×7)'
                      : targetContainer === 'sigilList'
                        ? 'Sigil Bag (10×7)'
                        : targetContainer === 'personalStash'
                          ? 'Personal Stash (10×5)'
                          : targetContainer === 'sharedStash'
                            ? `Shared Stash Page ${stashPage + 1}`
                            : 'Belt (8 Slots)'}
                  </strong>
                </span>
                {preSocketsApplyToTab && preSocketCount > 0 && (
                  <span className="rounded border border-rarity-gem/45 bg-rarity-gem/10 px-2 py-0.5 font-mono text-[10px] text-rarity-gem">
                    {preSocketCount}S
                    {selectedPreFillGem
                      ? ` · ${selectedPreFillGem.typeName} ${formatRomanGrade(selectedPreFillGem.grade)}`
                      : ' · Empty'}
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
              {/* Target Container */}
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="forge-target"
                  className="font-mono text-[11px] text-ash uppercase"
                >
                  Target Container
                </label>
                <div className="flex gap-1.5">
                  <select
                    id="forge-target"
                    value={targetContainer}
                    onChange={(e) => setTargetContainer(e.target.value as SpawnTargetContainer)}
                    className="stone-input min-w-0 flex-1 rounded px-2.5 py-1.5 text-xs"
                  >
                    <option value="invList">Backpack (10×7)</option>
                    <option value="sigilList">Sigil Bag (10×7)</option>
                    <option value="personalStash">Personal Stash (10×5)</option>
                    <option value="sharedStash">Shared Stash (10×13)</option>
                    <option value="spdList">Belt (8 Slots)</option>
                  </select>

                  {targetContainer === 'sharedStash' && (
                    <select
                      aria-label="Shared Stash Target Page"
                      value={String(stashPage)}
                      onChange={(e) => setStashPage(clampInt(Number(e.target.value), 0, 99))}
                      className="stone-input w-24 shrink-0 rounded px-2 py-1.5 font-mono text-xs"
                    >
                      {Array.from({ length: 100 }, (_, i) => (
                        <option key={i} value={String(i)}>
                          Page {i + 1}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>

              {/* Item Level & Identified */}
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="forge-ilvl"
                    className="font-mono text-[11px] text-ash uppercase"
                  >
                    Item Level (iCreateLvl)
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setItemLevel(Math.max(1, heroLevel));
                      setIlvlDirty(false);
                    }}
                    className="font-mono text-[10px] text-gold hover:text-gold-bright cursor-pointer"
                    title={`Reset to Hero Level (${Math.max(1, heroLevel)})`}
                  >
                    Hero Lv {Math.max(1, heroLevel)}
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="forge-ilvl"
                    type="number"
                    min={1}
                    max={255}
                    value={itemLevel}
                    onChange={(e) => {
                      const parsed = Number.parseInt(e.target.value, 10);
                      if (Number.isFinite(parsed)) {
                        setItemLevel(clampInt(parsed, 1, 255));
                        setIlvlDirty(true);
                      }
                    }}
                    className="stone-input w-24 rounded px-2.5 py-1.5 font-mono text-xs"
                  />
                  <label
                    htmlFor="forge-identified"
                    className="stone-inset flex flex-1 cursor-pointer items-center gap-2 rounded px-2.5 py-1.5 text-xs text-parchment select-none"
                  >
                    <input
                      id="forge-identified"
                      type="checkbox"
                      checked={identified}
                      onChange={(e) => setIdentified(e.target.checked)}
                      className="h-3.5 w-3.5 accent-gold cursor-pointer"
                    />
                    Identified
                  </label>
                </div>
              </div>

              {/* Pre-Socket Count 0..6 */}
              <div className="flex flex-col gap-1">
                <span className="font-mono text-[11px] text-ash uppercase">
                  Pre-Sockets (0–{MAX_SOCKETS})
                </span>
                <div className="inline-flex rounded border border-gold-dim/40 bg-stone-recessed p-0.5">
                  {SOCKET_COUNT_OPTIONS.map((cnt) => {
                    const active = preSocketCount === cnt;
                    return (
                      <button
                        key={cnt}
                        type="button"
                        onClick={() => setPreSocketCount(cnt)}
                        className={`flex-1 rounded py-1 font-mono text-xs font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'bg-gold/25 text-gold-bright ring-1 ring-gold/60'
                            : 'text-ash hover:bg-stone-hover hover:text-parchment'
                        }`}
                        title={`Pre-configure spawned gear with ${cnt} socket${cnt === 1 ? '' : 's'}`}
                      >
                        {cnt}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Optional Pre-Fill Gem */}
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="forge-prefill-gem"
                    className="font-mono text-[11px] text-ash uppercase"
                  >
                    Pre-Fill Gem
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const nextOnlyX = !preFillGradeXOnly;
                      setPreFillGradeXOnly(nextOnlyX);
                      if (nextOnlyX && selectedPreFillGem && selectedPreFillGem.grade !== 10) {
                        const gradeXMatch = catalogs.gems.find(
                          (g) => g.typeName === selectedPreFillGem.typeName && g.grade === 10,
                        );
                        setPreFillGemId(gradeXMatch ? gradeXMatch.itemId : 0);
                      }
                    }}
                    className={`rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors cursor-pointer ${
                      preFillGradeXOnly
                        ? 'border-gold bg-gold/20 text-gold-bright'
                        : 'border-gold-dim/35 bg-stone-recessed text-ash hover:text-parchment'
                    }`}
                    title="Filter Pre-Fill Gem list to Grade X gems only"
                  >
                    {preFillGradeXOnly ? 'Grade X Only' : 'All Grades'}
                  </button>
                </div>
                <select
                  id="forge-prefill-gem"
                  value={String(preFillGemId)}
                  onChange={(e) => {
                    const nextGemId = Number(e.target.value);
                    setPreFillGemId(nextGemId);
                    if (nextGemId > 0 && preSocketCount === 0) {
                      setPreSocketCount(MAX_SOCKETS);
                    }
                  }}
                  className="stone-input rounded px-2.5 py-1.5 text-xs"
                >
                  <option value="0">None (Empty Sockets)</option>
                  {preFillGemOptions.map((g) => (
                    <option key={g.itemId} value={String(g.itemId)}>
                      {g.typeName} {formatRomanGrade(g.grade)} — Wpn: {g.weaponText} / Arm:{' '}
                      {g.armorText}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Active Pre-Fill Gem Preview or Reload Hint */}
            {selectedPreFillGem && preSocketCount > 0 && (
              <div className="stone-inset mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded px-3 py-1.5 text-[11px]">
                <span className="inline-flex items-center gap-2 font-medium text-parchment">
                  <ItemSprite
                    curs={getGemSpriteCurs(selectedPreFillGem, catalogs)}
                    alt={selectedPreFillGem.name}
                    crispShadow
                    className="h-5 w-5 shrink-0"
                    fallback={
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: getGemColor(selectedPreFillGem.typeName) }}
                        aria-hidden="true"
                      />
                    }
                  />
                  Auto-socketing {preSocketCount}× {selectedPreFillGem.typeName}{' '}
                  {formatRomanGrade(selectedPreFillGem.grade)} on gear:
                </span>
                <span className="text-ash">
                  <strong className="text-crimson-bright">Wpn:</strong>{' '}
                  {selectedPreFillGem.weaponText}
                  {' · '}
                  <strong className="text-mana-bright">Arm:</strong> {selectedPreFillGem.armorText}
                </span>
              </div>
            )}

            {showPreSocketReloadHint && (
              <div className="mt-2.5 flex items-center gap-2 rounded border border-rarity-rare/50 bg-rarity-rare/10 px-3 py-2 text-[11px] text-parchment">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rarity-rare" aria-hidden="true" />
                <span>
                  <strong className="text-rarity-rare">TH4 Reload Note:</strong> Empty extra sockets
                  on Magic/Rare/Unique/Set items trim on reload — pick a{' '}
                  <strong className="text-gold-bright">Pre-Fill Gem</strong> above so all{' '}
                  {preSocketCount} sockets persist permanently.
                </span>
              </div>
            )}
          </div>

          {/* Mode Tabs */}
          <div
            role="tablist"
            aria-label="Sanctuary Item Forge Modes"
            className="flex flex-wrap gap-1.5 border-b border-gold-dim/35 pb-2.5"
          >
            {(
              [
                {
                  id: 'uniques',
                  label: 'Uniques',
                  count: includeRawUniques ? catalogCounts.allUniques : catalogCounts.trueUniques,
                  Icon: Crown,
                  accent: 'text-rarity-unique',
                },
                {
                  id: 'sets',
                  label: 'Sets',
                  count: `${catalogCounts.sets} / ${catalogCounts.setPieces}`,
                  Icon: Sparkles,
                  accent: 'text-rarity-set',
                },
                {
                  id: 'gems',
                  label: 'Gems',
                  count: catalogCounts.gems,
                  Icon: Gem,
                  accent: 'text-rarity-gem',
                },
                {
                  id: 'sigils',
                  label: 'Sigils',
                  count: catalogCounts.sigils,
                  Icon: Flame,
                  accent: 'text-rarity-sigil',
                },
                {
                  id: 'base',
                  label: 'Base Gear',
                  count: catalogCounts.baseItems,
                  Icon: Swords,
                  accent: 'text-rarity-normal',
                },
              ] as const
            ).map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-2 rounded border px-3.5 py-2 font-display text-xs font-semibold tracking-wider uppercase transition-all cursor-pointer ${
                    isActive
                      ? 'border-gold bg-gradient-to-b from-gold/16 to-stone-elevated text-gold-bright shadow-[var(--shadow-gold-glow)]'
                      : 'border-gold-dim/30 bg-stone/70 text-ash hover:border-gold-dim/75 hover:bg-stone-hover hover:text-parchment'
                  }`}
                >
                  <tab.Icon className={`h-3.5 w-3.5 ${tab.accent}`} aria-hidden="true" />
                  <span>{tab.label}</span>
                  <span className="rounded bg-obsidian/90 px-1.5 py-0.5 font-mono text-[10px] text-ash">
                    {typeof tab.count === 'number' ? tab.count.toLocaleString('en-US') : tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Search & Mode-Specific Filters Bar */}
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[220px] flex-1">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-rune"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    activeTab === 'uniques' || activeTab === 'sets'
                      ? 'Search name, base item, ID, or stats (e.g. crit, all resist, life steal, magic find, +spells)...'
                      : activeTab === 'gems'
                        ? 'Search Gems by family, grade, or weapon/armor bonus…'
                        : activeTab === 'sigils'
                          ? 'Filter Sigils by ID (2504–2508)…'
                          : 'Search 2,895 Base items by name, type, or ID…'
                  }
                  className="stone-input w-full rounded py-2 pr-8 pl-9 text-xs"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 text-rune hover:text-parchment cursor-pointer"
                    aria-label="Clear search"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {(activeTab === 'uniques' || activeTab === 'sets' || activeTab === 'base') && (
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={255}
                    value={minLvlInput}
                    onChange={(e) => setMinLvlInput(e.target.value)}
                    placeholder="Min Lv"
                    aria-label="Minimum Level"
                    className="stone-input w-20 rounded px-2 py-2 font-mono text-xs"
                  />
                  <span className="text-xs text-rune">–</span>
                  <input
                    type="number"
                    min={0}
                    max={255}
                    value={maxLvlInput}
                    onChange={(e) => setMaxLvlInput(e.target.value)}
                    placeholder="Max Lv"
                    aria-label="Maximum Level"
                    className="stone-input w-20 rounded px-2 py-2 font-mono text-xs"
                  />
                </div>
              )}

              {(activeTab === 'uniques' || activeTab === 'base') && (
                <div className="flex items-center gap-1.5">
                  <ArrowUpDown className="h-3.5 w-3.5 text-gold-dim" aria-hidden="true" />
                  <select
                    aria-label="Sort items"
                    value={activeTab === 'uniques' ? uniqueSort : baseSort}
                    onChange={(e) => {
                      const next = e.target.value as CatalogSortOption;
                      if (activeTab === 'uniques') {
                        setUniqueSort(next);
                      } else {
                        setBaseSort(next);
                      }
                    }}
                    className="stone-input rounded px-2.5 py-2 text-xs"
                  >
                    {SORT_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        Sort: {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Level Tier Quick Chips + Contextual Right Controls (Uniques & Base Gear) */}
            {(activeTab === 'uniques' || activeTab === 'base') && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-[10px] tracking-wider text-ash uppercase">
                    Level:
                  </span>
                  {LEVEL_TIER_PRESETS.map((preset) => {
                    const isActive =
                      minLvlInput.trim() === preset.min && maxLvlInput.trim() === preset.max;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          setMinLvlInput(preset.min);
                          setMaxLvlInput(preset.max);
                        }}
                        className={`rounded border px-2 py-0.5 font-mono text-[11px] font-medium transition-colors cursor-pointer ${
                          isActive
                            ? 'border-gold bg-gold/20 text-gold-bright'
                            : 'border-gold-dim/30 bg-stone-recessed text-ash hover:border-gold-dim/70 hover:text-parchment'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}

                  {(searchQuery.trim() !== '' ||
                    statFilter !== '' ||
                    minLvlInput.trim() !== '' ||
                    maxLvlInput.trim() !== '' ||
                    (activeTab === 'uniques'
                      ? uniqueSlot !== 'all'
                      : baseSlot !== 'all')) && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setStatFilter('');
                        setMinLvlInput('');
                        setMaxLvlInput('');
                        if (activeTab === 'uniques') {
                          setUniqueSlot('all');
                          setUniqueWeaponSub('all');
                          setUniqueArmorSub('all');
                        } else {
                          setBaseSlot('all');
                          setBaseWeaponSub('all');
                          setBaseArmorSub('all');
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded border border-gold-dim/35 bg-stone/70 px-2 py-0.5 text-[11px] text-ash transition-colors hover:border-gold hover:text-gold-bright cursor-pointer"
                      title="Clear search, stat filter, level range, and slot filters"
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      Reset
                    </button>
                  )}
                </div>

                {activeTab === 'uniques' && (
                  <label
                    htmlFor="forge-include-raw"
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-rarity-rare/35 bg-stone-recessed px-2.5 py-1 text-[11px] text-ash select-none hover:border-rarity-rare/70 hover:text-parchment"
                    title="Warning: Unmatched UniqueList rows (uidMatched === false) do not match a base ItemData iUid — they include unused, cancelled, or legacy entries that may render with unexpected base types or stats in TH4."
                  >
                    <input
                      id="forge-include-raw"
                      type="checkbox"
                      checked={includeRawUniques}
                      onChange={(e) => setIncludeRawUniques(e.target.checked)}
                      className="h-3.5 w-3.5 accent-rarity-rare cursor-pointer"
                    />
                    <AlertTriangle className="h-3 w-3 text-rarity-rare" aria-hidden="true" />
                    <span>Include raw/mismatched UniqueList rows</span>
                  </label>
                )}

                {activeTab === 'base' && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[11px] text-ash uppercase">Quality:</span>
                    {(['normal', 'magic', 'rare', 'crafted'] as const).map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => setBaseQuality(q)}
                        className={`rounded border px-2 py-0.5 text-[11px] font-semibold capitalize transition-colors cursor-pointer ${
                          baseQuality === q
                            ? 'border-gold bg-gold/20 text-gold-bright'
                            : 'border-gold-dim/30 bg-stone-recessed text-ash hover:text-parchment'
                        }`}
                      >
                        {q}
                      </button>
                    ))}

                    {baseQuality === 'crafted' && (
                      <select
                        aria-label="Craft Tier"
                        value={String(baseCraftTier)}
                        onChange={(e) =>
                          setBaseCraftTier(clampInt(Number(e.target.value), 0, MAX_CRAFT_TIER))
                        }
                        className="stone-input rounded px-2 py-0.5 font-mono text-[11px]"
                      >
                        {Array.from({ length: MAX_CRAFT_TIER + 1 }, (_, t) => (
                          <option key={t} value={String(t)}>
                            Tier {t}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Quick Stat Filter Chips (Uniques & Sets) */}
            {(activeTab === 'uniques' || activeTab === 'sets') && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono text-[10px] tracking-wider text-ash uppercase">
                  Stat:
                </span>
                {QUICK_STAT_FILTERS.map((preset) => {
                  const isActive = statFilter === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        setStatFilter((prev) => (prev === preset.id ? '' : preset.id))
                      }
                      className={`rounded border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                        isActive
                          ? 'border-gold bg-gold/22 text-gold-bright shadow-[inset_0_1px_0_rgba(255,236,179,0.2)]'
                          : 'border-rarity-magic/30 bg-stone-recessed text-ash hover:border-rarity-magic/70 hover:text-rarity-magic'
                      }`}
                      title={`Filter items containing ${preset.label}`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
                {statFilter && (
                  <button
                    type="button"
                    onClick={() => setStatFilter('')}
                    className="inline-flex items-center gap-1 rounded border border-gold-dim/35 bg-stone/70 px-2 py-0.5 text-[11px] text-ash hover:border-gold hover:text-gold-bright cursor-pointer"
                    title="Clear active stat filter"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                    Clear
                  </button>
                )}
              </div>
            )}

            {/* 2-Tier Granular Slot & Sub-Type Navigation Bar (Uniques & Base Gear) */}
            {(activeTab === 'uniques' || activeTab === 'base') && (() => {
              const isUniques = activeTab === 'uniques';
              const tier1Tabs = isUniques ? UNIQUE_TIER1_TABS : BASE_TIER1_TABS;
              const activeSlot = isUniques ? uniqueSlot : baseSlot;
              const activeWeaponSub = isUniques ? uniqueWeaponSub : baseWeaponSub;
              const activeArmorSub = isUniques ? uniqueArmorSub : baseArmorSub;
              const counts = isUniques ? uniqueCategoryCounts : baseCategoryCounts;

              const selectSlot = (nextSlot: SlotCategoryFilter) => {
                if (isUniques) {
                  setUniqueSlot(nextSlot);
                  setUniqueWeaponSub('all');
                  setUniqueArmorSub('all');
                } else {
                  setBaseSlot(nextSlot);
                  setBaseWeaponSub('all');
                  setBaseArmorSub('all');
                }
              };

              return (
                <div className="flex flex-col gap-1.5">
                  {/* Tier 1 — Main Equipment Slot / Category Tabs */}
                  <div
                    role="tablist"
                    aria-label={isUniques ? 'Unique item slot categories' : 'Base gear categories'}
                    className="flex flex-wrap items-center gap-1.5"
                  >
                    {tier1Tabs.map((tab) => {
                      const isActive = activeSlot === tab.id;
                      const count = counts.tier1[tab.id];
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          aria-selected={isActive}
                          onClick={() => selectSlot(tab.id)}
                          className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                            isActive
                              ? 'border-gold bg-gold/20 text-gold-bright shadow-[inset_0_1px_0_rgba(255,236,179,0.22)]'
                              : count === 0
                                ? 'border-gold-dim/18 bg-stone-recessed/50 text-rune hover:border-gold-dim/45 hover:text-ash'
                                : 'border-gold-dim/32 bg-stone-recessed text-ash hover:border-gold-dim/75 hover:bg-stone-hover/70 hover:text-parchment'
                          }`}
                        >
                          <span>{tab.label}</span>
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                              isActive
                                ? 'bg-obsidian/80 text-gold-bright'
                                : 'bg-obsidian/70 text-rune'
                            }`}
                          >
                            {count.toLocaleString('en-US')}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Tier 2 — Contextual Sub-Tabs for Weapons */}
                  {activeSlot === 'weapons' && (
                    <div
                      role="tablist"
                      aria-label="Weapon sub-types"
                      className="stone-inset flex flex-wrap items-center gap-1.5 rounded border-l-2 border-l-gold/80 px-2.5 py-2"
                    >
                      <span className="mr-0.5 inline-flex items-center gap-1 font-mono text-[10px] tracking-wider text-gold uppercase">
                        <Swords className="h-3 w-3" aria-hidden="true" />
                        Weapons:
                      </span>
                      {WEAPON_SUB_TABS.map((sub) => {
                        const isActive = activeWeaponSub === sub.id;
                        const count = counts.weaponSubs[sub.id];
                        return (
                          <button
                            key={sub.id}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            onClick={() =>
                              isUniques ? setUniqueWeaponSub(sub.id) : setBaseWeaponSub(sub.id)
                            }
                            className={`inline-flex items-center gap-1 whitespace-nowrap rounded border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                              isActive
                                ? 'border-gold bg-gold/22 text-gold-bright'
                                : count === 0
                                  ? 'border-gold-dim/15 bg-obsidian/40 text-rune hover:border-gold-dim/40 hover:text-ash'
                                  : 'border-gold-dim/28 bg-stone/75 text-ash hover:border-gold-dim/70 hover:text-parchment'
                            }`}
                          >
                            <span>{sub.label}</span>
                            <span
                              className={`font-mono text-[10px] ${
                                isActive ? 'text-gold-bright/90' : 'text-rune'
                              }`}
                            >
                              {count.toLocaleString('en-US')}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Tier 2 — Contextual Sub-Tabs for Armor */}
                  {activeSlot === 'armor' && (
                    <div
                      role="tablist"
                      aria-label="Armor weight sub-types"
                      className="stone-inset flex flex-wrap items-center gap-1.5 rounded border-l-2 border-l-gold/80 px-2.5 py-2"
                    >
                      <span className="mr-0.5 inline-flex items-center gap-1 font-mono text-[10px] tracking-wider text-gold uppercase">
                        <Shield className="h-3 w-3" aria-hidden="true" />
                        Armor:
                      </span>
                      {ARMOR_SUB_TABS.map((sub) => {
                        const isActive = activeArmorSub === sub.id;
                        const count = counts.armorSubs[sub.id];
                        return (
                          <button
                            key={sub.id}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            onClick={() =>
                              isUniques ? setUniqueArmorSub(sub.id) : setBaseArmorSub(sub.id)
                            }
                            className={`inline-flex items-center gap-1 whitespace-nowrap rounded border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                              isActive
                                ? 'border-gold bg-gold/22 text-gold-bright'
                                : count === 0
                                  ? 'border-gold-dim/15 bg-obsidian/40 text-rune hover:border-gold-dim/40 hover:text-ash'
                                  : 'border-gold-dim/28 bg-stone/75 text-ash hover:border-gold-dim/70 hover:text-parchment'
                            }`}
                          >
                            <span>{sub.label}</span>
                            <span
                              className={`font-mono text-[10px] ${
                                isActive ? 'text-gold-bright/90' : 'text-rune'
                              }`}
                            >
                              {count.toLocaleString('en-US')}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Gems Grade & Family Filters */}
            {activeTab === 'gems' && (
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setGemGradeFilter((prev) => (prev === 10 ? 'all' : 10))}
                    className={`rounded border px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                      gemGradeFilter === 10
                        ? 'border-gold bg-gold/20 text-gold-bright'
                        : 'border-gold-dim/35 bg-stone-recessed text-ash hover:text-parchment'
                    }`}
                  >
                    Grade X Only
                  </button>
                  <select
                    value={gemGradeFilter === 'all' ? 'all' : String(gemGradeFilter)}
                    onChange={(e) =>
                      setGemGradeFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))
                    }
                    aria-label="Filter gems by grade"
                    className="stone-input rounded px-2.5 py-1 font-mono text-xs"
                  >
                    <option value="all">All Grades (I–X)</option>
                    {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((g) => (
                      <option key={g} value={String(g)}>
                        Grade {formatRomanGrade(g)} ({g})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setGemFamilyFilter('all')}
                    className={`rounded border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                      gemFamilyFilter === 'all'
                        ? 'border-gold bg-gold/20 text-gold-bright'
                        : 'border-gold-dim/30 bg-stone-recessed text-ash hover:text-parchment'
                    }`}
                  >
                    All 12 Families
                  </button>
                  {gemFamilies.map((fam) => {
                    const active = gemFamilyFilter === fam;
                    const color = getGemColor(fam);
                    return (
                      <button
                        key={fam}
                        type="button"
                        onClick={() => setGemFamilyFilter((prev) => (prev === fam ? 'all' : fam))}
                        className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                          active
                            ? 'border-gold bg-stone-elevated text-parchment'
                            : 'border-gold-dim/25 bg-stone-recessed text-ash hover:border-gold-dim/65 hover:text-parchment'
                        }`}
                      >
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: color }}
                          aria-hidden="true"
                        />
                        {fam}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Sigils Quality Picker & Sigil Bag Hint */}
            {activeTab === 'sigils' && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-rarity-sigil/35 bg-rarity-sigil/8 px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] text-ash uppercase">Sigil Quality:</span>
                  {(['rare', 'magic', 'normal'] as const).map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => setSigilQuality(q)}
                      className={`rounded border px-2.5 py-1 text-xs font-semibold capitalize transition-colors cursor-pointer ${
                        sigilQuality === q
                          ? q === 'rare'
                            ? 'border-rarity-rare bg-rarity-rare/20 text-rarity-rare'
                            : q === 'magic'
                              ? 'border-rarity-magic bg-rarity-magic/20 text-rarity-magic'
                              : 'border-rarity-normal bg-rarity-normal/20 text-rarity-normal'
                          : 'border-gold-dim/30 bg-stone-recessed text-ash hover:text-parchment'
                      }`}
                    >
                      {q === 'rare' ? 'Rare (0x84 · MF 6500)' : q}
                    </button>
                  ))}
                </div>

                {targetContainer !== 'sigilList' && (
                  <button
                    type="button"
                    onClick={() => setTargetContainer('sigilList')}
                    className="btn-stone rounded px-2.5 py-1 text-[11px] uppercase"
                  >
                    Switch Target to Sigil Bag
                  </button>
                )}
              </div>
            )}


          </div>

          {/* ================================================================
              TAB 1: UNIQUES (Paginated 40/page)
              ================================================================ */}
          {activeTab === 'uniques' && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ash">
                <span>
                  Showing{' '}
                  <strong className="font-mono text-parchment">
                    {filteredUniques.length === 0 ? 0 : pageStart + 1}–
                    {Math.min(pageStart + PAGE_SIZE, filteredUniques.length)}
                  </strong>{' '}
                  of{' '}
                  <strong className="font-mono text-parchment">
                    {filteredUniques.length.toLocaleString('en-US')}
                  </strong>{' '}
                  Uniques
                </span>
                <PaginationControls
                  page={safePage}
                  totalPages={totalPages}
                  onPageChange={setPage}
                />
              </div>

              {pagedUniques.length === 0 ? (
                <div className="stone-inset rounded py-10 text-center text-xs text-ash">
                  No Uniques match your search or level filter.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                  {pagedUniques.map((u) => {
                    const base = catalogs.itemById.get(u.baseIdx);
                    const activeGemBonus = selectedPreFillGem
                      ? getGemBonusText(selectedPreFillGem, base)
                      : null;

                    return (
                      <div
                        key={u.uIdx}
                        className="stone-card group relative flex items-start justify-between gap-3 overflow-hidden rounded px-3 py-2.5 transition-all duration-150 hover:-translate-y-0.5 hover:border-rarity-unique/75 hover:shadow-[0_6px_18px_rgba(201,162,75,0.14)]"
                      >
                        <span
                          className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] opacity-60 transition-opacity group-hover:opacity-100"
                          style={{
                            background:
                              'linear-gradient(90deg, transparent, rgba(201, 162, 75, 0.85), transparent)',
                          }}
                          aria-hidden="true"
                        />
                        <div
                          className="stone-inset flex h-12 w-11 shrink-0 items-center justify-center rounded border border-rarity-unique/45"
                          style={{
                            background:
                              'radial-gradient(circle at 50% 45%, rgba(201, 162, 75, 0.22) 0%, #09080b 78%)',
                          }}
                        >
                          <ItemSprite
                            curs={getUniqueSpriteCurs(u, catalogs)}
                            alt={u.name}
                            crispShadow
                            className="h-full w-full p-0.5"
                            fallback={
                              <Crown className="h-4 w-4 text-rarity-unique/70" aria-hidden="true" />
                            }
                          />
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate font-display text-sm font-semibold text-rarity-unique">
                              {u.name}
                            </span>
                            {!u.uidMatched && (
                              <span
                                className="rounded border border-rarity-rare/50 bg-rarity-rare/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-rarity-rare uppercase"
                                title="Raw/mismatched UniqueList row (uidMatched === false)"
                              >
                                Raw
                              </span>
                            )}
                          </div>

                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-ash">
                            <span className="text-parchment/85">
                              {base?.name ?? `Base #${u.baseIdx}`}
                            </span>
                            <span className="text-rune">•</span>
                            <span className="font-mono">Lv {u.minLvl}</span>
                            <span className="text-rune">•</span>
                            <span className="inline-flex items-center gap-0.5 font-mono">
                              <Grid2x2 className="h-3 w-3 text-gold-dim" aria-hidden="true" />
                              {u.w}×{u.h}
                            </span>
                            <span className="text-rune">•</span>
                            <span className="font-mono text-rune">uIdx #{u.uIdx}</span>
                          </div>

                          <AffixLineList
                            affixes={u.affixes}
                            expanded={Boolean(expandedAffixUIds[u.uIdx])}
                            onToggle={() =>
                              setExpandedAffixUIds((prev) => ({
                                ...prev,
                                [u.uIdx]: !prev[u.uIdx],
                              }))
                            }
                          />

                          {preSocketCount > 0 && activeGemBonus && (
                            <div className="mt-1 truncate text-[10px] text-rarity-gem">
                              +{preSocketCount}× {activeGemBonus}
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => handleSpawnUnique(u)}
                          className="btn-gold shrink-0 rounded px-3 py-1.5 text-[11px] uppercase"
                        >
                          <PackagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                          Spawn
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {totalPages > 1 && (
                <div className="flex justify-end">
                  <PaginationControls
                    page={safePage}
                    totalPages={totalPages}
                    onPageChange={setPage}
                  />
                </div>
              )}
            </div>
          )}

          {/* ================================================================
              TAB 2: SETS (26 Sets / 120 Pieces + Spawn Full Set)
              ================================================================ */}
          {activeTab === 'sets' && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ash">
                <span>
                  Showing{' '}
                  <strong className="font-mono text-parchment">{filteredSets.length}</strong> Sets (
                  <strong className="font-mono text-parchment">
                    {filteredSets.reduce((acc, g) => acc + g.pieces.length, 0)}
                  </strong>{' '}
                  pieces)
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCollapsedSets({})}
                    className="btn-stone rounded px-2 py-1 text-[11px]"
                  >
                    Expand All
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next: Record<number, boolean> = {};
                      for (const g of filteredSets) next[g.set.setId] = true;
                      setCollapsedSets(next);
                    }}
                    className="btn-stone rounded px-2 py-1 text-[11px]"
                  >
                    Collapse All
                  </button>
                </div>
              </div>

              {filteredSets.length === 0 ? (
                <div className="stone-inset rounded py-10 text-center text-xs text-ash">
                  No Sets match your search or level filter.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                  {filteredSets.map(({ set, pieces, minLvl, maxLvl }) => {
                    const isCollapsed = Boolean(collapsedSets[set.setId]);
                    return (
                      <div
                        key={set.setId}
                        className="stone-card relative overflow-hidden rounded-md border-rarity-set/40 transition-colors hover:border-rarity-set/75"
                      >
                        <span
                          className="pointer-events-none absolute inset-x-0 top-0 h-[2px]"
                          style={{
                            background:
                              'linear-gradient(90deg, transparent, rgba(54, 211, 105, 0.85), transparent)',
                          }}
                          aria-hidden="true"
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rarity-set/25 bg-gradient-to-b from-rarity-set/10 to-stone-elevated/70 px-3.5 py-2.5">
                          <button
                            type="button"
                            onClick={() =>
                              setCollapsedSets((prev) => ({
                                ...prev,
                                [set.setId]: !prev[set.setId],
                              }))
                            }
                            className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                          >
                            {isCollapsed ? (
                              <ChevronRight className="h-4 w-4 shrink-0 text-ash" />
                            ) : (
                              <ChevronDown className="h-4 w-4 shrink-0 text-ash" />
                            )}
                            <div className="min-w-0">
                              <div className="truncate font-display text-sm font-semibold text-rarity-set">
                                {set.name}
                              </div>
                              <div className="font-mono text-[10px] text-ash">
                                {pieces.length} pieces · Lv{' '}
                                {minLvl === maxLvl ? minLvl : `${minLvl}–${maxLvl}`} · Set #
                                {set.setId}
                              </div>
                            </div>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleSpawnFullSet(set, pieces)}
                            className="btn-gold shrink-0 rounded px-3 py-1.5 text-[11px] uppercase"
                            title={`Spawn all ${pieces.length} pieces of ${set.name} into target container`}
                          >
                            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                            Spawn Full Set ({pieces.length})
                          </button>
                        </div>

                        {/* Set Piece-Count Bonuses Strip */}
                        {set.bonuses && set.bonuses.length > 0 && (
                          <div className="border-b border-gold-dim/20 bg-obsidian/55 px-3.5 py-2">
                            <div className="space-y-1">
                              {set.bonuses.map((tier) => (
                                <div
                                  key={tier.pieces}
                                  className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[11px] leading-snug text-rarity-set"
                                >
                                  <span className="shrink-0 font-mono text-[10px] font-semibold text-rarity-set/85">
                                    ({tier.pieces}) Set:
                                  </span>
                                  <span className="text-rarity-set/95">
                                    {tier.lines.join(' · ')}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {!isCollapsed && (
                          <div className="divide-y divide-gold-dim/15 p-2">
                            {pieces.map((piece) => {
                              const base = catalogs.itemById.get(piece.baseIdx);
                              return (
                                <div
                                  key={piece.uIdx}
                                  className="flex items-start justify-between gap-2.5 px-2 py-2 hover:bg-stone-hover/40"
                                >
                                  <div className="stone-inset flex h-12 w-10 shrink-0 items-center justify-center rounded border-rarity-set/35">
                                    <ItemSprite
                                      curs={getUniqueSpriteCurs(piece, catalogs)}
                                      alt={piece.name}
                                      crispShadow
                                      className="h-full w-full p-0.5"
                                      fallback={
                                        <Sparkles
                                          className="h-3.5 w-3.5 text-rarity-set/70"
                                          aria-hidden="true"
                                        />
                                      }
                                    />
                                  </div>

                                  <div className="min-w-0 flex-1">
                                    <div className="truncate text-xs font-semibold text-rarity-set/95">
                                      {piece.name}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-ash">
                                      <span>{base?.name ?? `Base #${piece.baseIdx}`}</span>
                                      <span className="text-rune">•</span>
                                      <span className="font-mono">Lv {piece.minLvl}</span>
                                      <span className="text-rune">•</span>
                                      <span className="font-mono">
                                        {piece.w}×{piece.h}
                                      </span>
                                    </div>

                                    <AffixLineList
                                      affixes={piece.affixes}
                                      expanded={Boolean(expandedAffixUIds[piece.uIdx])}
                                      onToggle={() =>
                                        setExpandedAffixUIds((prev) => ({
                                          ...prev,
                                          [piece.uIdx]: !prev[piece.uIdx],
                                        }))
                                      }
                                    />
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => handleSpawnUnique(piece)}
                                    className="btn-stone shrink-0 rounded px-2.5 py-1 text-[11px] uppercase"
                                  >
                                    Spawn
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ================================================================
              TAB 3: GEMS (120 Gems across 12 families × Grade I–X)
              ================================================================ */}
          {activeTab === 'gems' && (
            <div className="flex flex-col gap-3">
              <div className="text-xs text-ash">
                Showing{' '}
                <strong className="font-mono text-parchment">{filteredGems.length}</strong> of{' '}
                <strong className="font-mono text-parchment">{catalogs.gems.length}</strong> Gems
              </div>

              {filteredGems.length === 0 ? (
                <div className="stone-inset rounded py-10 text-center text-xs text-ash">
                  No Gems match your current search, grade, or family filter.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                  {filteredGems.map((gem) => {
                    const color = getGemColor(gem.typeName);
                    return (
                      <div
                        key={gem.itemId}
                        className="stone-card flex items-center justify-between gap-3 rounded px-3.5 py-2.5"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <div
                            className="stone-inset flex h-12 w-11 shrink-0 items-center justify-center rounded border"
                            style={{
                              borderColor: `${color}66`,
                              boxShadow: `var(--shadow-stone-inset), 0 0 10px ${color}28`,
                            }}
                          >
                            <ItemSprite
                              curs={getGemSpriteCurs(gem, catalogs)}
                              alt={gem.name}
                              crispShadow
                              className="h-full w-full p-1"
                              fallback={
                                <span
                                  className="flex h-7 w-7 items-center justify-center rounded-full border font-display text-xs font-bold text-white"
                                  style={{
                                    borderColor: color,
                                    background: `radial-gradient(circle at 35% 30%, ${color}, rgba(9,8,11,0.92) 85%)`,
                                  }}
                                >
                                  {formatRomanGrade(gem.grade)}
                                </span>
                              }
                            />
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className="font-display text-sm font-semibold"
                                style={{ color }}
                              >
                                {gem.typeName}
                              </span>
                              <span className="rounded bg-obsidian px-1.5 py-0.5 font-mono text-[10px] text-parchment">
                                Grade {formatRomanGrade(gem.grade)}
                              </span>
                              <span className="font-mono text-[10px] text-rune">
                                #{gem.itemId}
                              </span>
                            </div>

                            <div className="mt-1 space-y-0.5 text-[11px]">
                              <div className="truncate text-parchment/90" title={gem.weaponText}>
                                <span className="font-mono text-[10px] text-crimson-bright uppercase">
                                  Weapon:{' '}
                                </span>
                                {gem.weaponText}
                              </div>
                              <div className="truncate text-parchment/90" title={gem.armorText}>
                                <span className="font-mono text-[10px] text-mana-bright uppercase">
                                  Armor:{' '}
                                </span>
                                {gem.armorText}
                              </div>
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 flex-col gap-1">
                          <button
                            type="button"
                            onClick={() => handleSpawnGem(gem, 1)}
                            className="btn-gold rounded px-2.5 py-1 text-[11px] uppercase"
                          >
                            Spawn
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSpawnGem(gem, 6)}
                            className="btn-stone rounded px-2.5 py-0.5 text-[10px] uppercase"
                            title={`Spawn 6 copies of ${gem.name}`}
                          >
                            Spawn 6×
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ================================================================
              TAB 4: SIGILS (5 Sigils: 2504..2508, default Rare 0x84 / iMF=6500)
              ================================================================ */}
          {activeTab === 'sigils' && (
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {sigilEntries.map((sigil, idx) => (
                  <div
                    key={sigil.id}
                    className="stone-card flex flex-col justify-between gap-3 rounded-md border-rarity-sigil/40 p-3.5"
                  >
                    <div>
                      <div className="flex items-center gap-2.5">
                        <div className="stone-inset flex h-12 w-11 shrink-0 items-center justify-center rounded border-rarity-sigil/45">
                          <ItemSprite
                            curs={sigil.iCurs}
                            alt={sigil.name}
                            crispShadow
                            className="h-full w-full p-1"
                            fallback={
                              <Flame className="h-5 w-5 text-rarity-sigil/80" aria-hidden="true" />
                            }
                          />
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-display text-sm font-semibold text-rarity-sigil">
                              {sigil.name} #{idx + 1}
                            </span>
                            <RarityBadge
                              rarity={
                                sigilQuality === 'rare'
                                  ? 'rare'
                                  : sigilQuality === 'magic'
                                    ? 'magic'
                                    : 'normal'
                              }
                              label={sigilQuality.toUpperCase()}
                            />
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-ash">
                            <span>ItemData #{sigil.id}</span>
                            <span className="text-rune">•</span>
                            <span>0x{sigil.id.toString(16).toUpperCase()}</span>
                            <span className="text-rune">•</span>
                            <span>
                              {sigil.w}×{sigil.h}
                            </span>
                          </div>
                        </div>
                      </div>

                      <p className="mt-2 text-[11px] leading-relaxed text-ash">
                        {sigilQuality === 'rare'
                          ? 'Spawns as Rare Sigil (flags 0x84, iMF 6500) with fresh RNG seed — rolls full Rare sigil affixes in TH4.'
                          : sigilQuality === 'magic'
                            ? 'Spawns as Magic Sigil (flags 0x40) with fresh RNG seed.'
                            : 'Spawns as Normal plain Sigil (flags 0x10000).'}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleSpawnSigil(sigil, 1)}
                        className="btn-gold flex-1 rounded px-3 py-1.5 text-[11px] uppercase"
                      >
                        <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                        Spawn Sigil
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSpawnSigil(sigil, 5)}
                        className="btn-stone rounded px-2.5 py-1.5 text-[11px] uppercase"
                        title={`Spawn 5 copies of Sigil #${sigil.id}`}
                      >
                        5×
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ================================================================
              TAB 5: BASE GEAR (2,895 Items, paginated 40/page)
              ================================================================ */}
          {activeTab === 'base' && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ash">
                <span>
                  Showing{' '}
                  <strong className="font-mono text-parchment">
                    {filteredBaseItems.length === 0 ? 0 : pageStart + 1}–
                    {Math.min(pageStart + PAGE_SIZE, filteredBaseItems.length)}
                  </strong>{' '}
                  of{' '}
                  <strong className="font-mono text-parchment">
                    {filteredBaseItems.length.toLocaleString('en-US')}
                  </strong>{' '}
                  Base Items
                </span>
                <PaginationControls
                  page={safePage}
                  totalPages={totalPages}
                  onPageChange={setPage}
                />
              </div>

              {pagedBaseItems.length === 0 ? (
                <div className="stone-inset rounded py-10 text-center text-xs text-ash">
                  No Base items match your search, category, or level filter.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                  {pagedBaseItems.map((it) => {
                    const isGold = it.id === 0;
                    const socketable = isSocketableBaseItem(it);
                    const dmg =
                      it.minDmg > 0 || it.maxDmg > 0
                        ? it.minDmg === it.maxDmg || it.maxDmg === 0
                          ? `${it.minDmg || it.maxDmg}`
                          : `${it.minDmg}–${it.maxDmg}`
                        : null;
                    const ac =
                      it.minAC > 0 || it.maxAC > 0
                        ? it.minAC === it.maxAC || it.maxAC === 0
                          ? `${it.minAC || it.maxAC}`
                          : `${it.minAC}–${it.maxAC}`
                        : null;

                    return (
                      <div
                        key={it.id}
                        className="stone-card flex items-center justify-between gap-3 rounded px-3 py-2.5 transition-colors hover:border-gold/65"
                      >
                        <div className="stone-inset flex h-12 w-11 shrink-0 items-center justify-center rounded border-gold-dim/35">
                          <ItemSprite
                            curs={it.iCurs}
                            alt={it.name || `Item #${it.id}`}
                            crispShadow
                            className="h-full w-full p-0.5"
                            fallback={
                              isGold ? (
                                <Coins className="h-4 w-4 text-gold" aria-hidden="true" />
                              ) : (
                                <Swords className="h-4 w-4 text-ash/60" aria-hidden="true" />
                              )
                            }
                          />
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`truncate font-display text-sm font-semibold ${
                                isGold
                                  ? 'text-gold-bright'
                                  : isGemItemId(it.id)
                                    ? 'text-rarity-gem'
                                    : isSigilItemId(it.id)
                                      ? 'text-rarity-sigil'
                                      : baseQuality === 'rare'
                                        ? 'text-rarity-rare'
                                        : baseQuality === 'magic'
                                          ? 'text-rarity-magic'
                                          : baseQuality === 'crafted'
                                            ? 'text-gold'
                                            : 'text-rarity-normal'
                              }`}
                            >
                              {it.name || `Item #${it.id}`}
                            </span>
                            <span className="font-mono text-[10px] text-rune">#{it.id}</span>
                          </div>

                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-ash">
                            <span className="font-mono">qLv {it.qlvl}</span>
                            <span className="text-rune">•</span>
                            <span className="font-mono">
                              {it.w}×{it.h}
                            </span>
                            {dmg && (
                              <>
                                <span className="text-rune">•</span>
                                <span className="inline-flex items-center gap-0.5 text-parchment/85">
                                  <Swords className="h-3 w-3 text-crimson-bright" />
                                  {dmg}
                                </span>
                              </>
                            )}
                            {ac && (
                              <>
                                <span className="text-rune">•</span>
                                <span className="inline-flex items-center gap-0.5 text-parchment/85">
                                  <Shield className="h-3 w-3 text-mana-bright" />
                                  AC {ac}
                                </span>
                              </>
                            )}
                            {it.maxDur > 0 && (
                              <>
                                <span className="text-rune">•</span>
                                <span className="font-mono">Dur {it.maxDur}</span>
                              </>
                            )}
                            {socketable && preSocketCount > 0 && (
                              <>
                                <span className="text-rune">•</span>
                                <span className="font-mono text-rarity-gem">
                                  {preSocketCount}S
                                </span>
                              </>
                            )}
                          </div>

                          {isGold && (
                            <div className="mt-1.5 flex items-center gap-1.5">
                              <Coins className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
                              <input
                                type="number"
                                min={1}
                                max={MAX_GOLD_STACK_NORMAL}
                                value={goldPileAmount}
                                onChange={(e) => {
                                  const v = Number.parseInt(e.target.value, 10);
                                  if (Number.isFinite(v)) {
                                    setGoldPileAmount(clampInt(v, 1, MAX_GOLD_STACK_NORMAL));
                                  }
                                }}
                                aria-label="Gold Pile Amount"
                                className="stone-input w-32 rounded px-2 py-0.5 font-mono text-[11px]"
                              />
                              <span className="font-mono text-[10px] text-rune">Gold</span>
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => handleSpawnBaseItem(it)}
                          className="btn-gold shrink-0 rounded px-3 py-1.5 text-[11px] uppercase"
                        >
                          <PackagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                          Spawn
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {totalPages > 1 && (
                <div className="flex justify-end">
                  <PaginationControls
                    page={safePage}
                    totalPages={totalPages}
                    onPageChange={setPage}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </StonePanel>
  );
}

interface AffixLineListProps {
  affixes?: readonly string[];
  expanded: boolean;
  onToggle: () => void;
}

const MAX_COLLAPSED_AFFIX_LINES = 5;

function AffixLineList({ affixes, expanded, onToggle }: AffixLineListProps) {
  if (!affixes || affixes.length === 0) return null;

  const hasOverflow = affixes.length > MAX_COLLAPSED_AFFIX_LINES;
  const visibleLines = expanded ? affixes : affixes.slice(0, MAX_COLLAPSED_AFFIX_LINES);
  const hiddenCount = affixes.length - MAX_COLLAPSED_AFFIX_LINES;

  return (
    <div className="mt-1.5 space-y-0.5 text-[11px] leading-snug text-rarity-magic">
      {visibleLines.map((line, idx) => (
        <div key={`${idx}:${line}`} className="break-words">
          {line}
        </div>
      ))}
      {hasOverflow && (
        <button
          type="button"
          onClick={onToggle}
          className="mt-0.5 inline-flex items-center font-mono text-[10px] font-semibold text-gold hover:text-gold-bright cursor-pointer"
        >
          {expanded ? 'Show less' : `+${hiddenCount} more`}
        </button>
      )}
    </div>
  );
}

interface PaginationControlsProps {
  page: number;
  totalPages: number;
  onPageChange: (nextPage: number) => void;
}

function PaginationControls({ page, totalPages, onPageChange }: PaginationControlsProps) {
  return (
    <div className="inline-flex items-center gap-1.5">
      <button
        type="button"
        disabled={page <= 1}
        onClick={() => onPageChange(Math.max(1, page - 1))}
        className="btn-stone rounded px-2.5 py-1 text-[11px]"
      >
        <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
        Prev
      </button>
      <span className="px-2 font-mono text-xs text-parchment">
        {page} / {totalPages}
      </span>
      <button
        type="button"
        disabled={page >= totalPages}
        onClick={() => onPageChange(Math.min(totalPages, page + 1))}
        className="btn-stone rounded px-2.5 py-1 text-[11px]"
      >
        Next
        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
