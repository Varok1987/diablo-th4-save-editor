import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Gem,
  Layers,
  Search,
  Shield,
  Sparkles,
  Swords,
  Trash2,
  X,
} from 'lucide-react';
import { ItemSprite } from '@/components/ItemSprite';
import {
  MAX_SOCKETS,
  clonePkItem,
  getGemBonusText,
  getGemSpriteCurs,
  setItemSockets,
} from '@/engine';
import type { GameCatalogs, GemEntry } from '@/types/catalog';
import type { PkItem } from '@/types/save';

export interface SocketEditorProps {
  item: PkItem;
  catalogs: GameCatalogs | null;
  onChange: (nextItem: PkItem) => void;
}

const ROMAN_GRADES = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'] as const;

interface GemFamilyVisual {
  readonly hex: string;
  readonly glow: string;
  readonly bg: string;
  readonly border: string;
  readonly short: string;
}

const GEM_FAMILY_VISUALS: Readonly<Record<string, GemFamilyVisual>> = {
  Ruby: {
    hex: '#ef4444',
    glow: 'rgba(239, 68, 68, 0.45)',
    bg: 'rgba(239, 68, 68, 0.16)',
    border: 'rgba(239, 68, 68, 0.65)',
    short: 'RUB',
  },
  Amber: {
    hex: '#f59e0b',
    glow: 'rgba(245, 158, 11, 0.45)',
    bg: 'rgba(245, 158, 11, 0.16)',
    border: 'rgba(245, 158, 11, 0.65)',
    short: 'AMB',
  },
  Sapphire: {
    hex: '#3b82f6',
    glow: 'rgba(59, 130, 246, 0.45)',
    bg: 'rgba(59, 130, 246, 0.16)',
    border: 'rgba(59, 130, 246, 0.65)',
    short: 'SAP',
  },
  Topaz: {
    hex: '#eab308',
    glow: 'rgba(234, 179, 8, 0.45)',
    bg: 'rgba(234, 179, 8, 0.16)',
    border: 'rgba(234, 179, 8, 0.65)',
    short: 'TOP',
  },
  Amethyst: {
    hex: '#c084fc',
    glow: 'rgba(192, 132, 252, 0.45)',
    bg: 'rgba(192, 132, 252, 0.16)',
    border: 'rgba(192, 132, 252, 0.65)',
    short: 'AME',
  },
  Diamond: {
    hex: '#e0f2fe',
    glow: 'rgba(186, 230, 253, 0.5)',
    bg: 'rgba(224, 242, 254, 0.14)',
    border: 'rgba(186, 230, 253, 0.7)',
    short: 'DIA',
  },
  Sodalite: {
    hex: '#60a5fa',
    glow: 'rgba(96, 165, 250, 0.45)',
    bg: 'rgba(96, 165, 250, 0.16)',
    border: 'rgba(96, 165, 250, 0.65)',
    short: 'SOD',
  },
  Onyx: {
    hex: '#94a3b8',
    glow: 'rgba(148, 163, 184, 0.4)',
    bg: 'rgba(100, 116, 139, 0.22)',
    border: 'rgba(148, 163, 184, 0.65)',
    short: 'ONX',
  },
  Spinel: {
    hex: '#fb7185',
    glow: 'rgba(251, 113, 133, 0.45)',
    bg: 'rgba(251, 113, 133, 0.16)',
    border: 'rgba(251, 113, 133, 0.65)',
    short: 'SPN',
  },
  Garnet: {
    hex: '#dc2626',
    glow: 'rgba(220, 38, 38, 0.45)',
    bg: 'rgba(185, 28, 28, 0.2)',
    border: 'rgba(220, 38, 38, 0.68)',
    short: 'GAR',
  },
  Citrine: {
    hex: '#fde047',
    glow: 'rgba(253, 224, 71, 0.42)',
    bg: 'rgba(250, 204, 21, 0.15)',
    border: 'rgba(253, 224, 71, 0.65)',
    short: 'CIT',
  },
  Chrysolite: {
    hex: '#4ade80',
    glow: 'rgba(74, 222, 128, 0.45)',
    bg: 'rgba(74, 222, 128, 0.16)',
    border: 'rgba(74, 222, 128, 0.65)',
    short: 'CHR',
  },
};

const DEFAULT_GEM_VISUAL: GemFamilyVisual = {
  hex: '#e066ff',
  glow: 'rgba(224, 102, 255, 0.4)',
  bg: 'rgba(224, 102, 255, 0.15)',
  border: 'rgba(224, 102, 255, 0.6)',
  short: 'GEM',
};

function getGemVisual(typeName: string | undefined): GemFamilyVisual {
  if (!typeName) return DEFAULT_GEM_VISUAL;
  return GEM_FAMILY_VISUALS[typeName] ?? DEFAULT_GEM_VISUAL;
}

function formatRomanGrade(grade: number): string {
  return ROMAN_GRADES[grade] ?? String(grade);
}

const SOCKET_COUNT_OPTIONS = [0, 1, 2, 3, 4, 5, 6] as const;

export function SocketEditor({ item, catalogs, onChange }: SocketEditorProps) {
  const [selectedSocket, setSelectedSocket] = useState<number>(0);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [gradeFilter, setGradeFilter] = useState<number | 'all'>(10);
  const [familyFilter, setFamilyFilter] = useState<string>('all');
  const [selectedGemId, setSelectedGemId] = useState<number | null>(null);

  const baseItem = useMemo(
    () => catalogs?.itemById.get(item.wIndx) ?? null,
    [catalogs, item.wIndx],
  );
  const isWeapon = baseItem?.iClass === 1;

  // Evaluate current socket state & TH4 reload behavior using the engine's exact rules.
  const socketStatus = useMemo(() => {
    let highestFilled = 0;
    for (let i = 0; i < MAX_SOCKETS; i++) {
      if ((item.iSockets[i] ?? 0) !== 0) {
        highestFilled = i + 1;
      }
    }
    const desiredTotal = Math.min(MAX_SOCKETS, Math.max(item.bExtraSockets, highestFilled));
    const probe = clonePkItem(item);
    return setItemSockets(probe, desiredTotal, item.iSockets);
  }, [item]);

  const totalSockets = socketStatus.totalSockets;

  const families = useMemo(() => {
    if (!catalogs) return [] as string[];
    const seen = new Set<string>();
    const list: string[] = [];
    for (const g of catalogs.gems) {
      if (!seen.has(g.typeName)) {
        seen.add(g.typeName);
        list.push(g.typeName);
      }
    }
    return list;
  }, [catalogs]);

  const filteredGems = useMemo(() => {
    if (!catalogs) return [] as GemEntry[];
    const q = searchQuery.trim().toLowerCase();
    return catalogs.gems.filter((gem) => {
      if (gradeFilter !== 'all' && gem.grade !== gradeFilter) return false;
      if (familyFilter !== 'all' && gem.typeName !== familyFilter) return false;
      if (q.length > 0) {
        const roman = formatRomanGrade(gem.grade).toLowerCase();
        const hay =
          `${gem.name} ${gem.typeName} grade ${gem.grade} ${roman} ${gem.weaponText} ${gem.armorText} ${gem.itemId}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [catalogs, searchQuery, gradeFilter, familyFilter]);

  const activeSelectedGem = useMemo<GemEntry | null>(() => {
    if (!catalogs) return null;
    if (selectedGemId !== null) {
      const found = catalogs.gemByItemId.get(selectedGemId);
      if (found) return found;
    }
    if (filteredGems.length > 0) return filteredGems[0]!;
    return catalogs.gems.find((g) => g.grade === 10) ?? catalogs.gems[0] ?? null;
  }, [catalogs, selectedGemId, filteredGems]);

  const socketedEntries = useMemo(() => {
    return Array.from({ length: MAX_SOCKETS }, (_, idx) => {
      const gemId = item.iSockets[idx] ?? 0;
      const gem = gemId !== 0 ? (catalogs?.gemByItemId.get(gemId) ?? null) : null;
      return { idx, gemId, gem };
    });
  }, [item.iSockets, catalogs]);

  const filledCount = useMemo(
    () => socketedEntries.filter((s) => s.gemId !== 0).length,
    [socketedEntries],
  );

  const handleSetSocketCount = (nextCount: number) => {
    const clamped = Math.max(0, Math.min(MAX_SOCKETS, nextCount));
    const nextGems = item.iSockets.map((gemId, idx) => (idx < clamped ? gemId : 0));
    const clone = clonePkItem(item);
    setItemSockets(clone, clamped, nextGems);
    onChange(clone);
    if (clamped > 0 && selectedSocket >= clamped) {
      setSelectedSocket(clamped - 1);
    }
  };

  const handleInsertGemAt = (slotIdx: number, gem: GemEntry) => {
    const nextGems = [...item.iSockets];
    nextGems[slotIdx] = gem.itemId;
    const nextTotal = Math.max(totalSockets, slotIdx + 1);
    const clone = clonePkItem(item);
    setItemSockets(clone, nextTotal, nextGems);
    onChange(clone);

    // Advance selection to the next open empty well for effortless multi-socketing
    const nextEmpty = nextGems.findIndex((id, i) => i > slotIdx && i < nextTotal && id === 0);
    if (nextEmpty !== -1) {
      setSelectedSocket(nextEmpty);
    } else {
      const firstEmpty = nextGems.findIndex((id, i) => i < nextTotal && id === 0);
      if (firstEmpty !== -1) {
        setSelectedSocket(firstEmpty);
      } else {
        setSelectedSocket(slotIdx);
      }
    }
  };

  const handleRemoveGemAt = (slotIdx: number) => {
    const nextGems = [...item.iSockets];
    nextGems[slotIdx] = 0;
    const clone = clonePkItem(item);
    setItemSockets(clone, totalSockets, nextGems);
    onChange(clone);
    setSelectedSocket(slotIdx);
  };

  const handleClearAllGems = () => {
    const clone = clonePkItem(item);
    setItemSockets(clone, totalSockets, [0, 0, 0, 0, 0, 0]);
    onChange(clone);
    setSelectedSocket(0);
  };

  const handleFillAllWithSelected = () => {
    if (!activeSelectedGem) return;
    const targetCount = totalSockets > 0 ? totalSockets : MAX_SOCKETS;
    const nextGems = Array.from({ length: MAX_SOCKETS }, (_, i) =>
      i < targetCount ? activeSelectedGem.itemId : 0,
    );
    const clone = clonePkItem(item);
    setItemSockets(clone, targetCount, nextGems);
    onChange(clone);
  };

  const fillCountLabel = totalSockets > 0 ? totalSockets : MAX_SOCKETS;

  return (
    <div className="stone-card rounded-md p-4">
      {/* Header & Socket Count Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Gem className="h-4 w-4 text-rarity-gem" aria-hidden="true" />
          <h3 className="font-display text-sm font-semibold tracking-wider text-gold-bright uppercase">
            6-Socket Gem Editor
          </h3>
          <span className="rounded border border-gold-dim/40 bg-stone-recessed px-2 py-0.5 font-mono text-[11px] text-ash">
            {filledCount}/{totalSockets} filled
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <span
            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium ${
              isWeapon
                ? 'border-crimson-bright/45 bg-crimson/15 text-parchment'
                : 'border-mana-bright/45 bg-mana/15 text-parchment'
            }`}
            title={
              isWeapon
                ? 'Base item has iClass === 1 (Weapon): socketed gems apply their Weapon bonuses.'
                : 'Base item has iClass !== 1 (Armor/Shield/Jewelry): socketed gems apply their Armor bonuses.'
            }
          >
            {isWeapon ? (
              <Swords className="h-3 w-3 text-crimson-bright" aria-hidden="true" />
            ) : (
              <Shield className="h-3 w-3 text-mana-bright" aria-hidden="true" />
            )}
            {isWeapon ? 'Weapon Bonuses Active' : 'Armor Bonuses Active'}
          </span>
        </div>
      </div>

      {/* Socket Count Selector 0..6 */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px] tracking-wider text-ash uppercase">
            Sockets:
          </span>
          <div className="inline-flex rounded border border-gold-dim/40 bg-stone-recessed p-0.5">
            {SOCKET_COUNT_OPTIONS.map((count) => {
              const isActive = totalSockets === count;
              return (
                <button
                  key={count}
                  type="button"
                  onClick={() => handleSetSocketCount(count)}
                  className={`min-w-[1.85rem] rounded px-2 py-1 font-mono text-xs font-semibold transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-gold/25 text-gold-bright ring-1 ring-gold/60'
                      : 'text-ash hover:bg-stone-hover hover:text-parchment'
                  }`}
                  title={`Set item to ${count} socket${count === 1 ? '' : 's'}`}
                >
                  {count}
                </button>
              );
            })}
          </div>
        </div>

        {filledCount > 0 && (
          <button
            type="button"
            onClick={handleClearAllGems}
            className="btn-stone rounded px-2.5 py-1 text-[11px] text-ash hover:text-crimson-bright"
            title="Remove all socketed gems while keeping current socket count"
          >
            <Trash2 className="h-3 w-3" aria-hidden="true" />
            Unsocket All
          </button>
        )}
      </div>

      {/* TH4 Reload Warning Banner when emptySocketsMayTrimOnReload is true */}
      {socketStatus.emptySocketsMayTrimOnReload && (
        <div
          role="note"
          className="mt-3 flex items-start gap-2.5 rounded border border-rarity-rare/55 bg-rarity-rare/10 px-3 py-2.5 text-xs text-parchment"
        >
          <AlertTriangle
            className="mt-0.5 h-4 w-4 shrink-0 text-rarity-rare"
            aria-hidden="true"
          />
          <div className="leading-relaxed">
            <span className="font-display font-semibold text-rarity-rare uppercase">
              TH4 Reload Note:{' '}
            </span>
            On Magic, Rare, Unique, and Set items (<span className="font-mono">wItemVer &ge; 5</span>
            ), empty extra sockets above the highest filled socket are trimmed when TH4 reloads the
            save. <strong className="text-gold-bright">Gem-filled sockets ALWAYS persist up to 6</strong>{' '}
            — insert gems into every socket to lock all {totalSockets} sockets permanently.
          </div>
        </div>
      )}

      {/* 6 Circular Gothic Socket Wells */}
      <div className="mt-3.5 grid grid-cols-2 gap-2.5">
        {socketedEntries.map(({ idx, gemId, gem }) => {
          const isOpen = idx < totalSockets;
          const isFilled = gemId !== 0;
          const isSelected = selectedSocket === idx;
          const visual = isFilled ? getGemVisual(gem?.typeName) : null;
          const activeBonus = gem ? getGemBonusText(gem, baseItem) : null;

          return (
            <div
              key={idx}
              role="button"
              tabIndex={0}
              onClick={() => setSelectedSocket(idx)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSelectedSocket(idx);
                }
              }}
              className={`group relative flex flex-col items-center rounded-md border px-2.5 py-3 text-center transition-all cursor-pointer ${
                isSelected
                  ? 'border-gold bg-stone-elevated shadow-[var(--shadow-gold-glow)]'
                  : isOpen
                    ? 'border-gold-dim/40 bg-stone-recessed/80 hover:border-gold-dim/80 hover:bg-stone-elevated/70'
                    : 'border-gold-dim/18 bg-stone-recessed/40 opacity-60 hover:opacity-90 hover:border-gold-dim/45'
              }`}
              title={
                isFilled && gem
                  ? `Socket ${idx + 1}: ${gem.name} — ${activeBonus}`
                  : isOpen
                    ? `Socket ${idx + 1}: Empty (click to select for gem insertion)`
                    : `Socket ${idx + 1}: Inactive (select and insert a gem to unlock)`
              }
            >
              {/* Socket index pill */}
              <span className="absolute top-1.5 left-2 font-mono text-[10px] text-rune">
                #{idx + 1}
              </span>

              {/* Remove gem button */}
              {isFilled && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleRemoveGemAt(idx);
                  }}
                  className="absolute top-1 right-1 flex h-5 w-5 items-center justify-center rounded-full border border-crimson-bright/40 bg-obsidian/90 text-ash transition-colors hover:border-crimson-bright hover:bg-crimson/40 hover:text-parchment cursor-pointer"
                  aria-label={`Remove gem from socket ${idx + 1}`}
                  title={`Remove gem from socket ${idx + 1}`}
                >
                  <X className="h-3 w-3" />
                </button>
              )}

              {/* Circular Gothic Socket Well */}
              <div
                className="relative mt-1 flex h-12 w-12 items-center justify-center rounded-full border-2 transition-transform group-hover:scale-105"
                style={
                  isFilled && visual
                    ? {
                        borderColor: visual.border,
                        background: `radial-gradient(circle at 35% 30%, ${visual.hex}, ${visual.bg} 55%, #09080b 100%)`,
                        boxShadow: `inset 0 2px 6px rgba(0,0,0,0.75), 0 0 14px ${visual.glow}`,
                      }
                    : {
                        borderColor: isSelected
                          ? 'rgba(201, 162, 75, 0.7)'
                          : isOpen
                            ? 'rgba(138, 109, 47, 0.45)'
                            : 'rgba(110, 102, 92, 0.25)',
                        background:
                          'radial-gradient(circle at 50% 40%, #15121c 0%, #07060a 100%)',
                        boxShadow: 'inset 0 3px 8px rgba(0,0,0,0.92)',
                      }
                }
              >
                {isFilled ? (
                  <>
                    <ItemSprite
                      curs={gem ? getGemSpriteCurs(gem, catalogs) : null}
                      alt={gem?.name ?? `Gem #${gemId}`}
                      crispShadow
                      className="h-9 w-9"
                      fallback={
                        <div className="flex flex-col items-center leading-none">
                          <span className="font-display text-xs font-bold text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.95)]">
                            {gem ? formatRomanGrade(gem.grade) : '?'}
                          </span>
                          <span className="mt-0.5 font-mono text-[8px] font-semibold tracking-wider text-white/90 drop-shadow-[0_1px_2px_rgba(0,0,0,0.95)]">
                            {visual?.short ?? 'GEM'}
                          </span>
                        </div>
                      }
                    />
                    {gem && (
                      <span
                        className="pointer-events-none absolute -right-1 -bottom-1 flex h-4 min-w-[1rem] items-center justify-center rounded-full border border-gold-dim/75 bg-obsidian/95 px-1 font-display text-[9px] font-bold leading-none text-gold-bright shadow"
                        aria-hidden="true"
                      >
                        {formatRomanGrade(gem.grade)}
                      </span>
                    )}
                  </>
                ) : (
                  <span className="font-mono text-[10px] text-rune">
                    {isOpen ? 'OPEN' : 'LOCK'}
                  </span>
                )}
              </div>

              {/* Socketed Gem Name & Active Bonus */}
              {isFilled ? (
                <div className="mt-2 w-full">
                  <div
                    className="truncate font-display text-xs font-semibold"
                    style={{ color: visual?.hex ?? '#e066ff' }}
                  >
                    {gem
                      ? `${gem.typeName} ${formatRomanGrade(gem.grade)}`
                      : `Gem #${gemId}`}
                  </div>
                  <div className="mt-1 min-h-[2rem] text-[11px] leading-snug break-words text-parchment/90">
                    {activeBonus ?? `ItemData #${gemId}`}
                  </div>
                </div>
              ) : (
                <div className="mt-2 w-full">
                  <div className="text-xs font-medium text-ash/80">
                    {isOpen ? 'Empty Well' : 'Locked Socket'}
                  </div>
                  <div className="mt-0.5 min-h-[2rem] text-[11px] text-rune">
                    {isSelected
                      ? 'Pick a gem below'
                      : isOpen
                        ? 'Click to socket'
                        : 'Click to unlock'}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Divider */}
      <hr className="gold-divider my-4" />

      {/* Searchable Gem Picker */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
            <span className="font-display text-xs font-semibold tracking-wider text-gold-bright uppercase">
              Gem Picker
            </span>
            <span className="text-[11px] text-ash">
              Target: <strong className="font-mono text-parchment">Socket #{selectedSocket + 1}</strong>
            </span>
          </div>

          <button
            type="button"
            disabled={!activeSelectedGem}
            onClick={handleFillAllWithSelected}
            className="btn-gold rounded px-3 py-1.5 text-[11px] uppercase"
            title={
              activeSelectedGem
                ? `Fill all ${fillCountLabel} sockets with ${activeSelectedGem.name}`
                : 'Select a gem first'
            }
          >
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            Fill All {fillCountLabel} Sockets
            {activeSelectedGem
              ? ` (${activeSelectedGem.typeName} ${formatRomanGrade(activeSelectedGem.grade)})`
              : ''}
          </button>
        </div>

        {!catalogs ? (
          <div className="stone-inset mt-3 rounded p-4 text-center text-xs text-ash">
            Loading TH4 Gem catalog (120 gems across 12 families)…
          </div>
        ) : (
          <>
            {/* Search & Grade Controls */}
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <div className="relative min-w-[180px] flex-1">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-rune"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search gems or bonuses (fire, crit, life, resist…)"
                  className="stone-input w-full rounded py-1.5 pr-7 pl-8 text-xs"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute top-1/2 right-2 -translate-y-1/2 text-rune hover:text-parchment cursor-pointer"
                    aria-label="Clear gem search"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setGradeFilter((prev) => (prev === 10 ? 'all' : 10))}
                className={`rounded border px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  gradeFilter === 10
                    ? 'border-gold bg-gold/20 text-gold-bright'
                    : 'border-gold-dim/40 bg-stone-recessed text-ash hover:border-gold-dim hover:text-parchment'
                }`}
                title="Toggle Grade X (maximum tier) filter"
              >
                Grade X Only
              </button>

              <select
                value={gradeFilter === 'all' ? 'all' : String(gradeFilter)}
                onChange={(e) =>
                  setGradeFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))
                }
                aria-label="Filter gems by grade"
                className="stone-input rounded px-2.5 py-1.5 font-mono text-xs"
              >
                <option value="all">All Grades (I–X)</option>
                {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((g) => (
                  <option key={g} value={String(g)}>
                    Grade {formatRomanGrade(g)} ({g})
                  </option>
                ))}
              </select>
            </div>

            {/* 12 Gem Family Filter Chips */}
            <div className="mt-2 flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setFamilyFilter('all')}
                className={`rounded border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                  familyFilter === 'all'
                    ? 'border-gold bg-gold/20 text-gold-bright'
                    : 'border-gold-dim/30 bg-stone-recessed text-ash hover:border-gold-dim/70 hover:text-parchment'
                }`}
              >
                All ({catalogs.gems.length})
              </button>
              {families.map((fam) => {
                const vis = getGemVisual(fam);
                const active = familyFilter === fam;
                return (
                  <button
                    key={fam}
                    type="button"
                    onClick={() => setFamilyFilter((prev) => (prev === fam ? 'all' : fam))}
                    className="inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer"
                    style={
                      active
                        ? {
                            borderColor: vis.border,
                            backgroundColor: vis.bg,
                            color: '#ece7db',
                          }
                        : {
                            borderColor: 'rgba(138, 109, 47, 0.25)',
                            backgroundColor: 'rgba(9, 8, 11, 0.85)',
                            color: '#a89f91',
                          }
                    }
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: vis.hex }}
                      aria-hidden="true"
                    />
                    {fam}
                  </button>
                );
              })}
            </div>

            {/* Filtered Gem List */}
            <div className="stone-inset mt-2.5 max-h-64 overflow-y-auto rounded p-1.5">
              {filteredGems.length === 0 ? (
                <div className="py-6 text-center text-xs text-ash">
                  No gems match the current filter.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-1.5">
                  {filteredGems.map((gem) => {
                    const vis = getGemVisual(gem.typeName);
                    const isPicked = activeSelectedGem?.itemId === gem.itemId;
                    return (
                      <div
                        key={gem.itemId}
                        role="button"
                        tabIndex={0}
                        onClick={() => setSelectedGemId(gem.itemId)}
                        onDoubleClick={() => {
                          setSelectedGemId(gem.itemId);
                          handleInsertGemAt(selectedSocket, gem);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedGemId(gem.itemId);
                          }
                        }}
                        className={`flex items-center justify-between gap-2.5 rounded border px-2.5 py-2 transition-colors cursor-pointer ${
                          isPicked
                            ? 'border-gold/80 bg-stone-elevated'
                            : 'border-transparent bg-stone/60 hover:border-gold-dim/45 hover:bg-stone-hover/70'
                        }`}
                      >
                        <div className="flex min-w-0 flex-1 items-start gap-2.5">
                          <span
                            className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border"
                            style={{
                              borderColor: vis.border,
                              background: `radial-gradient(circle at 35% 30%, ${vis.bg}, #09080b 82%)`,
                              boxShadow: `0 0 8px ${vis.glow}`,
                            }}
                          >
                            <ItemSprite
                              curs={getGemSpriteCurs(gem, catalogs)}
                              alt={gem.name}
                              crispShadow
                              className="h-6 w-6 shrink-0"
                              fallback={
                                <span
                                  className="font-display text-[11px] font-bold text-white"
                                  style={{ textShadow: '0 1px 2px rgba(0,0,0,0.95)' }}
                                >
                                  {formatRomanGrade(gem.grade)}
                                </span>
                              }
                            />
                          </span>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className="font-display text-xs font-semibold"
                                style={{ color: vis.hex }}
                              >
                                {gem.typeName}
                              </span>
                              <span className="rounded bg-obsidian px-1.5 py-0.5 font-mono text-[10px] text-ash">
                                Grade {formatRomanGrade(gem.grade)}
                              </span>
                              <span className="font-mono text-[10px] text-rune">
                                #{gem.itemId}
                              </span>
                            </div>

                            <div className="mt-1 grid grid-cols-1 gap-0.5 text-[11px] leading-snug">
                              <div
                                className={
                                  isWeapon ? 'font-medium text-parchment' : 'text-ash/75'
                                }
                                title={`Weapon: ${gem.weaponText}`}
                              >
                                <span className="font-mono text-[10px] text-crimson-bright/90 uppercase">
                                  Wpn:{' '}
                                </span>
                                {gem.weaponText}
                              </div>
                              <div
                                className={
                                  !isWeapon ? 'font-medium text-parchment' : 'text-ash/75'
                                }
                                title={`Armor: ${gem.armorText}`}
                              >
                                <span className="font-mono text-[10px] text-mana-bright/90 uppercase">
                                  Arm:{' '}
                                </span>
                                {gem.armorText}
                              </div>
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedGemId(gem.itemId);
                            handleInsertGemAt(selectedSocket, gem);
                          }}
                          className="btn-stone shrink-0 rounded px-2.5 py-1 text-[11px] uppercase"
                          title={`Insert ${gem.name} into Socket #${selectedSocket + 1}`}
                        >
                          Socket #{selectedSocket + 1}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
